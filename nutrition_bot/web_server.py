import os
import re
import hmac
import hashlib
import base64
import json
import asyncio
import logging
from urllib.parse import parse_qsl
from typing import Optional
from aiohttp import web

from .config import BOT_TOKEN
from .ai_service import analyze_food_image, analyze_meal_text
from .translator_service import translate_text_fast, translate_image_ocr
from .currency_service import get_bank_rates, generate_currency_infographic_bytes
from .database import (
    add_meal,
    get_today_meals,
    get_today_stats,
    get_user_profile,
    get_nutrition_precision,
    set_nutrition_precision,
    delete_meal_by_id,
)

logger = logging.getLogger(__name__)

WEB_DIR = os.path.join(os.path.dirname(__file__), "web")


def verify_telegram_init_data(init_data: str) -> Optional[int]:
    """
    Проверяет криптографическую подпись Telegram WebApp initData (HMAC-SHA256).
    Возвращает Telegram user_id или None, если подпись невалидна/отсутствует.
    """
    if not init_data or not BOT_TOKEN:
        return None
    try:
        parsed = dict(parse_qsl(init_data, keep_blank_values=True))
        received_hash = parsed.pop("hash", None)
        if not received_hash:
            return None

        data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(parsed.items()))
        secret_key = hmac.new(b"WebAppData", BOT_TOKEN.encode("utf-8"), hashlib.sha256).digest()
        calculated_hash = hmac.new(secret_key, data_check_string.encode("utf-8"), hashlib.sha256).hexdigest()

        if not hmac.compare_digest(calculated_hash, received_hash):
            return None

        user_raw = parsed.get("user")
        if not user_raw:
            return None
        user_obj = json.loads(user_raw)
        uid = user_obj.get("id")
        return int(uid) if uid is not None else None
    except Exception as e:
        logger.warning(f"Ошибка проверки Telegram initData: {e}")
        return None


def _extract_user_id(request: web.Request, body: Optional[dict] = None) -> Optional[int]:
    init_data = request.headers.get("X-Telegram-Init-Data", "")
    if not init_data and body:
        init_data = str(body.get("init_data", ""))
    return verify_telegram_init_data(init_data)


# Middleware для поддержки CORS и Telegram Web
@web.middleware
async def cors_middleware(request, handler):
    if request.method == "OPTIONS":
        response = web.Response(status=200)
    else:
        try:
            response = await handler(request)
        except web.HTTPException as ex:
            response = ex
        except Exception as e:
            logger.error(f"Необработанная ошибка запроса {request.path}: {e}")
            response = web.json_response({"error": str(e)}, status=500)

    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, X-Requested-With, X-Telegram-Init-Data"
    return response


async def handle_index(request):
    """Отдает главную страницу веб-интерфейса Telegram WebApp."""
    index_path = os.path.join(WEB_DIR, "index.html")
    return web.FileResponse(index_path)


async def handle_health(request):
    """Быстрый health-check для Render и keep-alive."""
    return web.json_response({"status": "ok"})


async def api_diary(request):
    """Возвращает дневник питания, статистику КБЖУ и профиль авторизованного пользователя Telegram."""
    user_id = _extract_user_id(request)
    if not user_id:
        return web.json_response({
            "authorized": False,
            "precision": "expert",
            "profile": {
                "daily_calories": 2000.0,
                "daily_proteins": 100.0,
                "daily_fats": 70.0,
                "daily_carbs": 250.0,
            },
            "stats": {"calories": 0.0, "proteins": 0.0, "fats": 0.0, "carbs": 0.0, "count": 0},
            "meals": [],
        })

    profile = await get_user_profile(user_id)
    stats = await get_today_stats(user_id)
    meals = await get_today_meals(user_id)
    precision = await get_nutrition_precision(user_id)

    return web.json_response({
        "authorized": True,
        "precision": precision,
        "profile": {
            "daily_calories": float(profile.get("daily_calories", 2000.0)),
            "daily_proteins": float(profile.get("daily_proteins", 100.0)),
            "daily_fats": float(profile.get("daily_fats", 70.0)),
            "daily_carbs": float(profile.get("daily_carbs", 250.0)),
        },
        "stats": stats,
        "meals": [
            {
                "id": m["id"],
                "meal_name": m["meal_name"],
                "calories": m["calories"],
                "proteins": m["proteins"],
                "fats": m["fats"],
                "carbs": m["carbs"],
                "weight_g": m["weight_g"],
                "time_local": m.get("time_local") or "",
            }
            for m in meals[:20]
        ],
    })


async def api_save_meal(request):
    """Сохраняет блюдо из Mini App в дневник SQLite пользователя."""
    try:
        data = await request.json()
        user_id = _extract_user_id(request, data)
        if not user_id:
            return web.json_response({"error": "Откройте Mini App внутри Telegram для сохранения в дневник"}, status=401)

        meal_id = await add_meal(
            user_id=user_id,
            meal_name=str(data.get("dish_name", "Блюдо"))[:120],
            calories=float(data.get("total_calories", 0)),
            proteins=float(data.get("total_proteins", 0)),
            fats=float(data.get("total_fats", 0)),
            carbs=float(data.get("total_carbs", 0)),
            weight_g=float(data.get("estimated_weight_g", 0)),
            confidence=int(data.get("confidence_score", 95)),
            advice=str(data.get("nutritionist_advice", ""))[:500],
        )
        stats = await get_today_stats(user_id)
        meals = await get_today_meals(user_id)
        return web.json_response({
            "saved": True,
            "meal_id": meal_id,
            "stats": stats,
            "meals": [
                {
                    "id": m["id"],
                    "meal_name": m["meal_name"],
                    "calories": m["calories"],
                    "proteins": m["proteins"],
                    "fats": m["fats"],
                    "carbs": m["carbs"],
                    "weight_g": m["weight_g"],
                    "time_local": m.get("time_local") or "",
                }
                for m in meals[:20]
            ],
        })
    except Exception as e:
        logger.error(f"Ошибка API save_meal: {e}")
        return web.json_response({"error": str(e)}, status=500)


async def api_delete_meal(request):
    """Удаляет конкретную запись из дневника пользователя."""
    try:
        user_id = _extract_user_id(request)
        if not user_id:
            return web.json_response({"error": "Требуется авторизация Telegram"}, status=401)
        meal_id = int(request.match_info["meal_id"])
        deleted = await delete_meal_by_id(user_id, meal_id)
        stats = await get_today_stats(user_id)
        meals = await get_today_meals(user_id)
        return web.json_response({
            "deleted": deleted,
            "stats": stats,
            "meals": [
                {
                    "id": m["id"],
                    "meal_name": m["meal_name"],
                    "calories": m["calories"],
                    "proteins": m["proteins"],
                    "fats": m["fats"],
                    "carbs": m["carbs"],
                    "weight_g": m["weight_g"],
                    "time_local": m.get("time_local") or "",
                }
                for m in meals[:20]
            ],
        })
    except Exception as e:
        logger.error(f"Ошибка API delete_meal: {e}")
        return web.json_response({"error": str(e)}, status=500)


async def api_set_precision(request):
    """Синхронизирует выбор точности анализа ('expert' / 'fast') с профилем пользователя."""
    try:
        data = await request.json()
        precision = data.get("precision", "expert")
        if precision not in ("expert", "fast"):
            precision = "expert"
        user_id = _extract_user_id(request, data)
        if user_id:
            await set_nutrition_precision(user_id, precision)
        return web.json_response({"precision": precision, "synced": bool(user_id)})
    except Exception as e:
        return web.json_response({"error": str(e)}, status=500)


async def api_analyze_food(request):
    """API анализа еды по фото (base64) или по тексту с поддержкой выбора точности."""
    try:
        data = await request.json()
        precision = data.get("precision", "expert")
        if precision not in ("expert", "fast"):
            precision = "expert"

        # Анализ по фото
        if "image_base64" in data and data["image_base64"]:
            b64_str = re.sub(r"^data:image/[^;]+;base64,", "", str(data["image_base64"]))
            img_bytes = base64.b64decode(b64_str)
            user_note = str(data.get("note", ""))
            res = await analyze_food_image(img_bytes, user_note=user_note, precision=precision)
            return web.json_response(res)

        # Анализ по тексту
        elif "text" in data and str(data["text"]).strip():
            res = await analyze_meal_text(str(data["text"]).strip(), precision=precision)
            return web.json_response(res)

        return web.json_response({"error": "Отсутствует фото или текст"}, status=400)
    except Exception as e:
        logger.error(f"Ошибка API analyze_food: {e}")
        return web.json_response({"error": str(e)}, status=500)


async def api_translate(request):
    """API перевода текста."""
    try:
        data = await request.json()
        text = str(data.get("text", "")).strip()
        target_lang = data.get("target_lang", "ru")
        style = data.get("style", "general")

        if not text:
            return web.json_response({"error": "Текст не передан"}, status=400)

        res = await translate_text_fast(text, target_lang=target_lang, style=style)
        return web.json_response(res)
    except Exception as e:
        logger.error(f"Ошибка API translate: {e}")
        return web.json_response({"error": str(e)}, status=500)


async def api_translate_photo(request):
    """API оптического распознавания (OCR) и перевода текста с фото."""
    try:
        data = await request.json()
        b64_raw = data.get("image_base64", "")
        if not b64_raw:
            return web.json_response({"error": "Изображение не передано"}, status=400)

        b64_str = re.sub(r"^data:image/[^;]+;base64,", "", str(b64_raw))
        img_bytes = base64.b64decode(b64_str)
        target_lang = data.get("target_lang", "ru")
        style = data.get("style", "general")

        res = await translate_image_ocr(img_bytes, target_lang=target_lang, style=style)
        return web.json_response(res)
    except Exception as e:
        logger.error(f"Ошибка API translate_photo: {e}")
        return web.json_response({"error": str(e)}, status=500)


async def api_currency(request):
    """API актуальных курсов валют (без блокировки event loop)."""
    try:
        force = request.query.get("refresh") == "1"
        banks, best_buy, best_sell, cbu_data = await asyncio.to_thread(get_bank_rates, force)
        return web.json_response({
            "cbu": cbu_data,
            "best_buy": best_buy,
            "best_sell": best_sell,
            "banks": banks
        })
    except Exception as e:
        logger.error(f"Ошибка API currency: {e}")
        return web.json_response({"error": str(e)}, status=500)


async def api_currency_infographic(request):
    """Отдает картинку инфографики курсов валют (без блокировки event loop)."""
    try:
        img_bytes = await asyncio.to_thread(generate_currency_infographic_bytes)
        return web.Response(body=img_bytes, content_type="image/jpeg")
    except Exception as e:
        return web.Response(text=str(e), status=500)


def create_web_app() -> web.Application:
    """
    Создает приложение aiohttp для Web App с увеличенным лимитом загрузки фото (до 20 МБ)
    и поддержкой CORS.
    """
    app = web.Application(
        client_max_size=20 * 1024 * 1024,  # 20 МБ для фото высокого разрешения
        middlewares=[cors_middleware]
    )

    # Роуты API
    app.router.add_get("/", handle_index)
    app.router.add_get("/health", handle_health)
    app.router.add_get("/api/diary", api_diary)
    app.router.add_post("/api/meals", api_save_meal)
    app.router.add_delete(r"/api/meals/{meal_id:\d+}", api_delete_meal)
    app.router.add_post("/api/precision", api_set_precision)
    app.router.add_post("/api/analyze-food", api_analyze_food)
    app.router.add_post("/api/translate", api_translate)
    app.router.add_post("/api/translate-photo", api_translate_photo)
    app.router.add_get("/api/currency", api_currency)
    app.router.add_get("/api/currency/infographic", api_currency_infographic)

    # Статические файлы (style.css, app.js)
    app.router.add_static("/", WEB_DIR)

    return app
