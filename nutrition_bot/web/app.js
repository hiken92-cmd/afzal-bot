// Telegram WebApp SDK
const tg = window.Telegram?.WebApp;
const initData = tg?.initData || "";

if (tg) {
  tg.ready();
  tg.expand();
  if (tg.initDataUnsafe?.user) {
    const u = tg.initDataUnsafe.user;
    const name = u.first_name || u.username || "Пользователь";
    document.getElementById("userName").textContent = name;
    document.getElementById("userAvatar").textContent = name.charAt(0).toUpperCase();
  }
  try {
    const manual = localStorage.getItem("color-scheme");
    if (!manual && (tg.colorScheme === "light" || tg.colorScheme === "dark")) {
      document.querySelector('meta[name="color-scheme"]').content = tg.colorScheme;
    }
  } catch (e) {}
}

// Theme toggle
const schemeMeta = document.querySelector('meta[name="color-scheme"]');
const osDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");

function getRenderedScheme() {
  const c = schemeMeta.content;
  if (c === "light" || c === "dark") return c;
  return osDarkQuery.matches ? "dark" : "light";
}

document.getElementById("themeToggle").addEventListener("click", () => {
  const target = getRenderedScheme() === "dark" ? "light" : "dark";
  const system = osDarkQuery.matches ? "dark" : "light";
  try {
    if (target === system) {
      localStorage.removeItem("color-scheme");
      schemeMeta.content = "light dark";
    } else {
      localStorage.setItem("color-scheme", target);
      schemeMeta.content = target;
    }
  } catch (e) {
    schemeMeta.content = target;
  }
  tg?.HapticFeedback?.selectionChanged?.();
});

window.addEventListener("storage", (e) => {
  if (e.key === "color-scheme") {
    schemeMeta.content = e.newValue === "light" || e.newValue === "dark" ? e.newValue : "light dark";
  }
});

// Toast helper
let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById("toastBanner");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
}

function authHeaders(extra = {}) {
  const h = { ...extra };
  if (initData) h["X-Telegram-Init-Data"] = initData;
  return h;
}

// Global State
let currentPrecision = "expert";
let currentStyle = "general";
let currentFoodData = null;
let currentPhotoBase64 = null;
let diaryAuthorized = false;
let diaryProfile = { daily_calories: 2000, daily_proteins: 100, daily_fats: 70, daily_carbs: 250 };
let currencyData = null;
let convDirection = "usd_to_uzs";
let convRateMode = "buy";

// Floating Dock Navigation
document.querySelectorAll(".nav-item").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll(".nav-item").forEach((b) => {
      const active = b === btn;
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    document.querySelectorAll(".view-section").forEach((sec) => {
      const active = sec.id === `view-${tab}`;
      sec.classList.toggle("active", active);
      sec.hidden = !active;
    });
    tg?.HapticFeedback?.selectionChanged?.();
    if (tab === "currency" && !currencyData) {
      loadCurrencyData();
    }
  });
});

// ==================== 1. НУТРИЦИОЛОГ & ДНЕВНИК ====================

async function loadDiary() {
  try {
    const resp = await fetch("/api/diary", { headers: authHeaders() });
    if (!resp.ok) return;
    const data = await resp.json();
    diaryAuthorized = Boolean(data.authorized);
    diaryProfile = data.profile || diaryProfile;

    if (data.precision === "expert" || data.precision === "fast") {
      setPrecisionUI(data.precision);
    }

    document.getElementById("diaryGuestHint").classList.toggle("hidden", diaryAuthorized);
    renderDiaryStats(data.stats || { calories: 0, proteins: 0, fats: 0, carbs: 0, count: 0 });
    renderMealHistory(data.meals || []);
  } catch (e) {
    console.warn("Diary load skipped:", e);
  }
}

function renderDiaryStats(stats) {
  const goalCal = Math.max(1, diaryProfile.daily_calories || 2000);
  const pct = Math.min(1, (stats.calories || 0) / goalCal);
  const circumference = 251.33;
  document.getElementById("calRingProgress").style.strokeDashoffset = String(circumference * (1 - pct));
  document.getElementById("diaryCalVal").textContent = Math.round(stats.calories || 0).toLocaleString("ru-RU");
  document.getElementById("diaryCalGoal").textContent = `из ${Math.round(goalCal).toLocaleString("ru-RU")}`;

  const protGoal = Math.max(1, diaryProfile.daily_proteins || 100);
  const fatGoal = Math.max(1, diaryProfile.daily_fats || 70);
  const carbGoal = Math.max(1, diaryProfile.daily_carbs || 250);

  document.getElementById("diaryProtLabel").textContent = `${Math.round(stats.proteins || 0)} / ${Math.round(protGoal)} г`;
  document.getElementById("diaryFatLabel").textContent = `${Math.round(stats.fats || 0)} / ${Math.round(fatGoal)} г`;
  document.getElementById("diaryCarbLabel").textContent = `${Math.round(stats.carbs || 0)} / ${Math.round(carbGoal)} г`;

  document.getElementById("diaryProtBar").style.width = `${Math.min(100, ((stats.proteins || 0) / protGoal) * 100)}%`;
  document.getElementById("diaryFatBar").style.width = `${Math.min(100, ((stats.fats || 0) / fatGoal) * 100)}%`;
  document.getElementById("diaryCarbBar").style.width = `${Math.min(100, ((stats.carbs || 0) / carbGoal) * 100)}%`;
}

function renderMealHistory(meals) {
  const card = document.getElementById("diaryListCard");
  const list = document.getElementById("mealHistoryList");
  document.getElementById("diaryCountBadge").textContent = String(meals.length);

  if (!meals.length) {
    card.classList.add("hidden");
    list.innerHTML = "";
    return;
  }

  card.classList.remove("hidden");
  list.innerHTML = "";
  meals.forEach((m) => {
    const li = document.createElement("li");
    li.className = "meal-history-item";

    const info = document.createElement("div");
    info.className = "meal-history-info";

    const title = document.createElement("strong");
    title.textContent = m.meal_name || "Блюдо";

    const meta = document.createElement("small");
    const timePart = m.time_local ? `${m.time_local} • ` : "";
    meta.textContent = `${timePart}${Math.round(m.calories)} ккал • ~${Math.round(m.weight_g || 0)} г (Б ${m.proteins.toFixed(0)} / Ж ${m.fats.toFixed(0)} / У ${m.carbs.toFixed(0)})`;

    info.appendChild(title);
    info.appendChild(meta);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "meal-delete-btn";
    delBtn.setAttribute("aria-label", `Удалить ${m.meal_name}`);
    delBtn.textContent = "×";
    delBtn.addEventListener("click", () => deleteMealEntry(m.id));

    li.appendChild(info);
    li.appendChild(delBtn);
    list.appendChild(li);
  });
}

async function deleteMealEntry(mealId) {
  try {
    const resp = await fetch(`/api/meals/${mealId}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    const res = await resp.json();
    if (!resp.ok || res.error) throw new Error(res.error || "Ошибка удаления");
    renderDiaryStats(res.stats);
    renderMealHistory(res.meals);
    tg?.HapticFeedback?.notificationOccurred?.("success");
    showToast("Запись удалена");
  } catch (e) {
    showToast(e.message);
  }
}

function setPrecisionUI(prec) {
  currentPrecision = prec;
  document.querySelectorAll(".seg-btn").forEach((b) => {
    const active = b.dataset.prec === prec;
    b.classList.toggle("active", active);
    b.setAttribute("aria-pressed", String(active));
  });
}

document.querySelectorAll(".seg-btn").forEach((btn) => {
  btn.addEventListener("click", async () => {
    const prec = btn.dataset.prec;
    setPrecisionUI(prec);
    tg?.HapticFeedback?.selectionChanged?.();
    if (diaryAuthorized) {
      fetch("/api/precision", {
        method: "POST",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ precision: prec }),
      }).catch(() => {});
    }
  });
});

// Upload & Photo Analysis
const foodPhotoInput = document.getElementById("foodPhotoInput");
const uploadIdle = document.getElementById("uploadIdle");
const uploadPreview = document.getElementById("uploadPreview");
const previewImage = document.getElementById("previewImage");
const loadingSpinner = document.getElementById("loadingSpinner");
const photoNoteRow = document.getElementById("photoNoteRow");
const nutritionResult = document.getElementById("nutritionResult");

document.getElementById("btnTriggerPhoto").addEventListener("click", () => {
  foodPhotoInput.click();
});

document.getElementById("btnResetPhoto").addEventListener("click", () => {
  currentPhotoBase64 = null;
  foodPhotoInput.value = "";
  document.getElementById("foodNoteInput").value = "";
  uploadPreview.classList.add("hidden");
  photoNoteRow.classList.add("hidden");
  uploadIdle.classList.remove("hidden");
});

foodPhotoInput.addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (ev) => {
    previewImage.src = ev.target.result;
    currentPhotoBase64 = ev.target.result.split(",")[1];
    uploadIdle.classList.add("hidden");
    uploadPreview.classList.remove("hidden");
    photoNoteRow.classList.remove("hidden");
    await analyzeCurrentPhoto();
  };
  reader.readAsDataURL(file);
});

document.getElementById("btnReanalyzePhoto").addEventListener("click", () => {
  if (currentPhotoBase64) analyzeCurrentPhoto();
});

document.getElementById("foodNoteInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && currentPhotoBase64) {
    e.preventDefault();
    analyzeCurrentPhoto();
  }
});

async function analyzeCurrentPhoto() {
  if (!currentPhotoBase64) return;
  loadingSpinner.classList.remove("hidden");
  nutritionResult.classList.add("hidden");
  try {
    const note = document.getElementById("foodNoteInput").value.trim();
    const resp = await fetch("/api/analyze-food", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        image_base64: currentPhotoBase64,
        note,
        precision: currentPrecision,
      }),
    });
    const data = await resp.json();
    if (!resp.ok || data.error) throw new Error(data.error || `HTTP ${resp.status}`);
    renderNutritionResult(data);
    tg?.HapticFeedback?.notificationOccurred?.("success");
  } catch (err) {
    showToast("Ошибка анализа: " + err.message);
  } finally {
    loadingSpinner.classList.add("hidden");
  }
}

async function analyzeTextMeal() {
  const input = document.getElementById("foodTextInput");
  const text = input.value.trim();
  if (!text) return;
  const btn = document.getElementById("btnAnalyzeText");
  btn.textContent = "…";
  btn.disabled = true;
  try {
    const resp = await fetch("/api/analyze-food", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, precision: currentPrecision }),
    });
    const data = await resp.json();
    if (!resp.ok || data.error) throw new Error(data.error || `HTTP ${resp.status}`);
    renderNutritionResult(data);
    tg?.HapticFeedback?.notificationOccurred?.("success");
  } catch (err) {
    showToast("Ошибка: " + err.message);
  } finally {
    btn.textContent = "↑";
    btn.disabled = false;
  }
}

document.getElementById("btnAnalyzeText").addEventListener("click", analyzeTextMeal);
document.getElementById("foodTextInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    analyzeTextMeal();
  }
});

function renderNutritionResult(data) {
  currentFoodData = data;
  nutritionResult.classList.remove("hidden");

  if (!data.is_food) {
    document.getElementById("resDishName").textContent = "Не похоже на еду";
    document.getElementById("resConfidence").textContent = "—";
    document.getElementById("resPortionMeta").textContent = "";
    document.getElementById("resCalories").textContent = "0";
    document.getElementById("resProteins").textContent = "0г";
    document.getElementById("resFats").textContent = "0г";
    document.getElementById("resCarbs").textContent = "0г";
    document.getElementById("adjustBar").classList.add("hidden");
    document.getElementById("resAuditBox").classList.add("hidden");
    document.getElementById("resHiddenAlert").classList.add("hidden");
    document.getElementById("resIngredientsBlock").classList.add("hidden");
    document.getElementById("btnSaveMeal").classList.add("hidden");
    document.getElementById("resAdviceText").textContent = data.nutritionist_advice || "На фото не найдено блюда.";
    return;
  }

  document.getElementById("adjustBar").classList.remove("hidden");
  document.getElementById("btnSaveMeal").classList.remove("hidden");
  document.getElementById("btnSaveMeal").disabled = false;
  document.getElementById("btnSaveMeal").textContent = "✅ Записать в дневник";

  document.getElementById("resDishName").textContent = data.dish_name || "Блюдо";
  const modelLabel = data.model_used && data.model_used.includes("lite") ? "Flash-Lite" : "3.5 Flash";
  document.getElementById("resConfidence").textContent = `${modelLabel} • ${data.confidence_score || 95}%`;
  updateNutritionNumbersUI(data);

  const auditBox = document.getElementById("resAuditBox");
  if (data.visual_audit) {
    document.getElementById("resAuditText").textContent = data.visual_audit;
    auditBox.classList.remove("hidden");
  } else {
    auditBox.classList.add("hidden");
  }

  const alertEl = document.getElementById("resHiddenAlert");
  if (data.hidden_calories_alert && !data.hidden_calories_alert.toLowerCase().includes("не обнаружено")) {
    alertEl.textContent = "⚠️ " + data.hidden_calories_alert;
    alertEl.classList.remove("hidden");
  } else {
    alertEl.classList.add("hidden");
  }

  const ingList = document.getElementById("resIngredientsList");
  ingList.innerHTML = "";
  if (data.ingredients && data.ingredients.length > 0) {
    data.ingredients.forEach((i) => {
      const li = document.createElement("li");
      const nameSpan = document.createElement("span");
      nameSpan.textContent = `${i.name || "Ингредиент"} (${i.weight_g || 0}г)`;
      const calStrong = document.createElement("strong");
      calStrong.textContent = `${i.calories || 0} ккал`;
      li.appendChild(nameSpan);
      li.appendChild(calStrong);
      ingList.appendChild(li);
    });
    document.getElementById("resIngredientsBlock").classList.remove("hidden");
  } else {
    document.getElementById("resIngredientsBlock").classList.add("hidden");
  }

  document.getElementById("resAdviceText").textContent = data.nutritionist_advice || "Приятного аппетита!";
  nutritionResult.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function updateNutritionNumbersUI(data) {
  document.getElementById("resPortionMeta").textContent = `Вес: ~${data.estimated_weight_g || 0} г • ${data.cooking_method || "Готовое блюдо"}`;
  document.getElementById("resCalories").textContent = data.total_calories || 0;
  document.getElementById("resProteins").textContent = `${data.total_proteins || 0}г`;
  document.getElementById("resFats").textContent = `${data.total_fats || 0}г`;
  document.getElementById("resCarbs").textContent = `${data.total_carbs || 0}г`;
}

document.querySelectorAll("#adjustBar [data-adj]").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (!currentFoodData || !currentFoodData.is_food) return;
    const act = btn.dataset.adj;
    if (act === "plus") {
      currentFoodData.total_calories = Math.round(currentFoodData.total_calories * 1.25);
      currentFoodData.total_proteins = +(currentFoodData.total_proteins * 1.25).toFixed(1);
      currentFoodData.total_fats = +(currentFoodData.total_fats * 1.25).toFixed(1);
      currentFoodData.total_carbs = +(currentFoodData.total_carbs * 1.25).toFixed(1);
      currentFoodData.estimated_weight_g = Math.round(currentFoodData.estimated_weight_g * 1.25);
    } else if (act === "minus") {
      currentFoodData.total_calories = Math.max(10, Math.round(currentFoodData.total_calories * 0.75));
      currentFoodData.total_proteins = Math.max(0.5, +(currentFoodData.total_proteins * 0.75).toFixed(1));
      currentFoodData.total_fats = Math.max(0.5, +(currentFoodData.total_fats * 0.75).toFixed(1));
      currentFoodData.total_carbs = Math.max(0.5, +(currentFoodData.total_carbs * 0.75).toFixed(1));
      currentFoodData.estimated_weight_g = Math.max(20, Math.round(currentFoodData.estimated_weight_g * 0.75));
    } else if (act === "no_oil") {
      currentFoodData.total_calories = Math.max(20, currentFoodData.total_calories - 100);
      currentFoodData.total_fats = Math.max(0, +(currentFoodData.total_fats - 11).toFixed(1));
      currentFoodData.cooking_method = "Без добавленного масла";
    } else if (act === "bread") {
      currentFoodData.total_calories += 150;
      currentFoodData.total_proteins = +(currentFoodData.total_proteins + 4).toFixed(1);
      currentFoodData.total_carbs = +(currentFoodData.total_carbs + 30).toFixed(1);
      currentFoodData.estimated_weight_g += 50;
    }
    updateNutritionNumbersUI(currentFoodData);
    tg?.HapticFeedback?.selectionChanged?.();
  });
});

document.getElementById("btnSaveMeal").addEventListener("click", async () => {
  if (!currentFoodData || !currentFoodData.is_food) return;
  if (!diaryAuthorized) {
    showToast("Сохранение в дневник доступно при запуске из Telegram");
    return;
  }
  const btn = document.getElementById("btnSaveMeal");
  btn.disabled = true;
  btn.textContent = "Сохраняю…";
  try {
    const resp = await fetch("/api/meals", {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(currentFoodData),
    });
    const res = await resp.json();
    if (!resp.ok || res.error) throw new Error(res.error || "Ошибка сохранения");
    renderDiaryStats(res.stats);
    renderMealHistory(res.meals);
    btn.textContent = "✓ Записано в дневник";
    tg?.HapticFeedback?.notificationOccurred?.("success");
    showToast("Блюдо добавлено в дневник");
  } catch (e) {
    btn.disabled = false;
    btn.textContent = "✅ Записать в дневник";
    showToast(e.message);
  }
});

// ==================== 2. ПЕРЕВОДЧИК 2.0 ====================

document.querySelectorAll(".subtab-btn").forEach((tab) => {
  tab.addEventListener("click", () => {
    const isText = tab.id === "trTabText";
    document.getElementById("trTabText").setAttribute("aria-selected", String(isText));
    document.getElementById("trTabPhoto").setAttribute("aria-selected", String(!isText));
    document.getElementById("trPanelText").hidden = !isText;
    document.getElementById("trPanelPhoto").hidden = isText;
    tg?.HapticFeedback?.selectionChanged?.();
  });
});

document.querySelectorAll(".style-chips .chip-btn").forEach((chip) => {
  chip.addEventListener("click", () => {
    document.querySelectorAll(".style-chips .chip-btn").forEach((c) => {
      const active = c === chip;
      c.classList.toggle("active", active);
      c.setAttribute("aria-pressed", String(active));
    });
    currentStyle = chip.dataset.style;
    tg?.HapticFeedback?.selectionChanged?.();
  });
});

const translateInput = document.getElementById("translateInput");
translateInput.addEventListener("input", () => {
  document.getElementById("trCharCount").textContent = `${translateInput.value.length} симв.`;
});

document.getElementById("btnClearTranslate").addEventListener("click", () => {
  translateInput.value = "";
  document.getElementById("trCharCount").textContent = "0 симв.";
  document.getElementById("translateOutputBox").classList.add("hidden");
  translateInput.focus();
});

document.getElementById("btnTranslate").addEventListener("click", async () => {
  const text = translateInput.value.trim();
  if (!text) return;
  const btn = document.getElementById("btnTranslate");
  const targetLang = document.getElementById("targetLangSelect").value;
  btn.textContent = "Перевожу…";
  btn.disabled = true;

  try {
    const resp = await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, target_lang: targetLang, style: currentStyle }),
    });
    const res = await resp.json();
    if (!resp.ok || res.error) throw new Error(res.error || `HTTP ${resp.status}`);
    document.getElementById("translateOutputMeta").textContent = "Перевод текста";
    document.getElementById("translateOutputText").textContent = res.translated_text || "";
    document.getElementById("ocrOriginalBox").classList.add("hidden");
    const box = document.getElementById("translateOutputBox");
    box.classList.remove("hidden");
    box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (err) {
    showToast("Ошибка перевода: " + err.message);
  } finally {
    btn.textContent = "Перевести";
    btn.disabled = false;
  }
});

// OCR перевод по фото
const ocrPhotoInput = document.getElementById("ocrPhotoInput");
document.getElementById("btnTriggerOcr").addEventListener("click", () => ocrPhotoInput.click());

ocrPhotoInput.addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const titleEl = document.getElementById("ocrTriggerTitle");
  titleEl.textContent = "Распознаю текст…";

  const reader = new FileReader();
  reader.onload = async (ev) => {
    try {
      const resp = await fetch("/api/translate-photo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image_base64: ev.target.result.split(",")[1],
          target_lang: document.getElementById("targetLangSelect").value,
          style: currentStyle,
        }),
      });
      const res = await resp.json();
      if (!resp.ok || res.error) throw new Error(res.error || `HTTP ${resp.status}`);
      if (!res.has_text) {
        showToast("Текст на фото не обнаружен");
        return;
      }
      document.getElementById("translateOutputMeta").textContent = `Фото OCR (${res.detected_lang || "авто"})`;
      document.getElementById("translateOutputText").textContent = res.translated_text || "";
      document.getElementById("ocrOriginalText").textContent = res.original_text || "";
      document.getElementById("ocrOriginalBox").classList.remove("hidden");
      const box = document.getElementById("translateOutputBox");
      box.classList.remove("hidden");
      box.scrollIntoView({ behavior: "smooth", block: "nearest" });
      tg?.HapticFeedback?.notificationOccurred?.("success");
    } catch (err) {
      showToast("Ошибка OCR: " + err.message);
    } finally {
      titleEl.textContent = "Загрузить фото с текстом";
      ocrPhotoInput.value = "";
    }
  };
  reader.readAsDataURL(file);
});

document.getElementById("btnCopyTranslation").addEventListener("click", async () => {
  const text = document.getElementById("translateOutputText").textContent;
  try {
    await navigator.clipboard.writeText(text);
    tg?.HapticFeedback?.notificationOccurred?.("success");
    showToast("Скопировано в буфер");
  } catch (e) {
    showToast("Не удалось скопировать");
  }
});

// ==================== 3. ВАЛЮТЧИК 2.0 ====================

async function loadCurrencyData(force = false) {
  try {
    const resp = await fetch(force ? "/api/currency?refresh=1" : "/api/currency");
    const data = await resp.json();
    if (!resp.ok || data.error) throw new Error(data.error || "Ошибка котировок");
    currencyData = data;

    const cbu = data.cbu;
    document.getElementById("cbuDate").textContent = cbu.usd.date || "Сегодня";
    document.getElementById("cbuUsdRate").textContent = cbu.usd.rate.toLocaleString("ru-RU", { minimumFractionDigits: 2 });

    const diffSign = cbu.usd.diff >= 0 ? "+" : "";
    const diffEl = document.getElementById("cbuUsdDiff");
    diffEl.textContent = `${diffSign}${cbu.usd.diff.toFixed(2)}`;
    diffEl.className = "diff " + (cbu.usd.diff >= 0 ? "positive" : "negative");

    document.getElementById("cbuEurRate").textContent = cbu.eur.rate.toLocaleString("ru-RU", { minimumFractionDigits: 2 });
    document.getElementById("cbuRubRate").textContent = cbu.rub.rate.toLocaleString("ru-RU", { minimumFractionDigits: 2 });

    renderBanksTable();
    renderQuickAmounts();
    calcCurrency();
  } catch (err) {
    showToast("Не удалось загрузить курсы");
  }
}

function renderBanksTable() {
  if (!currencyData) return;
  const query = document.getElementById("bankSearchInput").value.trim().toLowerCase();
  const tbody = document.getElementById("banksTableBody");
  tbody.innerHTML = "";

  const bestBuy = currencyData.best_buy;
  const bestSell = currencyData.best_sell;
  const filtered = currencyData.banks.filter((b) => b.name.toLowerCase().includes(query));

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="3" class="text-center muted">Банки не найдены</td></tr>';
    return;
  }

  filtered.forEach((b) => {
    const tr = document.createElement("tr");

    const tdName = document.createElement("td");
    const strongName = document.createElement("strong");
    strongName.textContent = b.name;
    tdName.appendChild(strongName);

    const tdBuy = document.createElement("td");
    tdBuy.className = "text-right";
    const buyWrap = document.createElement("div");
    buyWrap.className = "rate-cell";
    if (b.buy === bestBuy) {
      const badge = document.createElement("span");
      badge.className = "badge-top-buy";
      badge.textContent = "ТОП";
      buyWrap.appendChild(badge);
    }
    buyWrap.appendChild(document.createTextNode(b.buy.toLocaleString("ru-RU")));
    tdBuy.appendChild(buyWrap);

    const tdSell = document.createElement("td");
    tdSell.className = "text-right";
    const sellWrap = document.createElement("div");
    sellWrap.className = "rate-cell";
    if (b.sell === bestSell) {
      const badge = document.createElement("span");
      badge.className = "badge-top-sell";
      badge.textContent = "ТОП";
      sellWrap.appendChild(badge);
    }
    sellWrap.appendChild(document.createTextNode(b.sell.toLocaleString("ru-RU")));
    tdSell.appendChild(sellWrap);

    tr.appendChild(tdName);
    tr.appendChild(tdBuy);
    tr.appendChild(tdSell);
    tbody.appendChild(tr);
  });
}

document.getElementById("bankSearchInput").addEventListener("input", renderBanksTable);

document.getElementById("btnRefreshRates").addEventListener("click", () => {
  loadCurrencyData(true);
  showToast("Котировки обновлены");
});

document.querySelectorAll("[data-rate-mode]").forEach((btn) => {
  btn.addEventListener("click", () => {
    convRateMode = btn.dataset.rateMode;
    document.querySelectorAll("[data-rate-mode]").forEach((b) => {
      const active = b === btn;
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    calcCurrency();
    tg?.HapticFeedback?.selectionChanged?.();
  });
});

document.getElementById("btnSwapCurrency").addEventListener("click", () => {
  const inputEl = document.getElementById("convPrimaryInput");
  if (convDirection === "usd_to_uzs") {
    convDirection = "uzs_to_usd";
    document.getElementById("convPrimaryLabel").textContent = "🇺🇿 Отдаете (UZS)";
    document.getElementById("convResultLabel").textContent = "🇺🇸 Получаете (USD)";
    inputEl.value = "1000000";
  } else {
    convDirection = "usd_to_uzs";
    document.getElementById("convPrimaryLabel").textContent = "🇺🇸 Отдаете (USD)";
    document.getElementById("convResultLabel").textContent = "🇺🇿 Получаете (UZS)";
    inputEl.value = "100";
  }
  renderQuickAmounts();
  calcCurrency();
  tg?.HapticFeedback?.selectionChanged?.();
});

function renderQuickAmounts() {
  const row = document.getElementById("quickAmountsRow");
  row.innerHTML = "";
  const presets = convDirection === "usd_to_uzs"
    ? [{ label: "$50", val: 50 }, { label: "$100", val: 100 }, { label: "$500", val: 500 }, { label: "$1 000", val: 1000 }]
    : [{ label: "500 тыс", val: 500000 }, { label: "1 млн", val: 1000000 }, { label: "5 млн", val: 5000000 }, { label: "10 млн", val: 10000000 }];

  presets.forEach((p) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip-btn";
    b.textContent = p.label;
    b.addEventListener("click", () => {
      document.getElementById("convPrimaryInput").value = String(p.val);
      calcCurrency();
      tg?.HapticFeedback?.selectionChanged?.();
    });
    row.appendChild(b);
  });
}

function getActiveRate() {
  if (!currencyData) return { rate: 12000, desc: "курс" };
  if (convRateMode === "cbu") return { rate: currencyData.cbu.usd.rate, desc: "по курсу ЦБ РУз" };
  if (convRateMode === "sell") return { rate: currencyData.best_sell, desc: "по лучшему курсу продажи (купить $)" };
  return { rate: currencyData.best_buy, desc: "по лучшему курсу покупки (сдать $)" };
}

function calcCurrency() {
  if (!currencyData) return;
  const val = parseFloat(document.getElementById("convPrimaryInput").value) || 0;
  const { rate, desc } = getActiveRate();
  const outputEl = document.getElementById("convResultOutput");

  if (convDirection === "usd_to_uzs") {
    const total = Math.round(val * rate);
    outputEl.textContent = `${total.toLocaleString("ru-RU")} UZS`;
  } else {
    const totalUsd = rate > 0 ? val / rate : 0;
    outputEl.textContent = `$${totalUsd.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  document.getElementById("converterHint").textContent = `${desc}: ${rate.toLocaleString("ru-RU")} UZS за $1`;
}

document.getElementById("convPrimaryInput").addEventListener("input", calcCurrency);

// Init
loadDiary();
loadCurrencyData();
