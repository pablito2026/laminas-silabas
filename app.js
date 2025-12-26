let activity = null;
let solved = new Set();
let audioCache = new Map();

// Estado por item: { placedSyl, clicks, assembled }
let itemState = new Map();

// Ajustes avanzados
let hideSolvedSyllables = false;

function $(id) { return document.getElementById(id); }

async function loadActivity() {
  const res = await fetch("data/activity.json");
  activity = await res.json();
  $("title").textContent = activity.title || "Lámina";
}

function updateProgress() {
  const total = activity.items.length;
  $("progress").textContent = `${solved.size}/${total}`;
}

function playAudio(src, key) {
  if (!src) return;
  if (!audioCache.has(key)) audioCache.set(key, new Audio(src));
  const a = audioCache.get(key);
  a.currentTime = 0;
  a.play().catch(() => {});
}

function playSyllable(syl) {
  playAudio(activity.syllableAudios?.[syl], `syl:${syl}`);
}

function playWord(item) {
  playAudio(item.wordAudio, `word:${item.id}`);
}

function getOrInitState(item) {
  if (!itemState.has(item.id)) {
    itemState.set(item.id, { placedSyl: null, clicks: 0, assembled: false });
  }
  return itemState.get(item.id);
}

function gapForClicks(clicks) {
  const start = 140;
  const end = 6;
  const t = Math.min(clicks / 3, 1);
  return Math.round(start + (end - start) * t);
}

/* ======================
   AYUDA VISUAL
   ====================== */

function clearHints() {
  document.querySelectorAll(".hintTarget").forEach(el => el.classList.remove("hintTarget"));
  document.querySelectorAll(".hintSyl").forEach(el => el.classList.remove("hintSyl"));
}

function pickHelpTarget() {
  // Prioriza una palabra ya iniciada pero no completada
  const started = activity.items.find(it => {
    const st = getOrInitState(it);
    return st.placedSyl && !st.assembled;
  });
  if (started) return started;

  // Si no, el primer item pendiente
  return activity.items.find(it => !solved.has(it.id)) || null;
}

function showHelp() {
  clearHints();

  const target = pickHelpTarget();
  if (!target) {
    if ($("message")) $("message").textContent = "Todo completado. No hay ayuda pendiente.";
    return;
  }

  const syl = target.syllables[0];

  const card = document.querySelector(`.card[data-item-id="${target.id}"]`);
  if (card) card.classList.add("hintTarget");

  const sylEl = document.querySelector(`.syllable[data-syl="${syl}"]`);
  if (sylEl) sylEl.classList.add("hintSyl");

  if ($("message")) $("message").textContent = `Ayuda 💡: fíjate en la sílaba "${syl}" y en la imagen que parpadea.`;

  setTimeout(clearHints, 2500);
}

/* ======================
   RENDER
   ====================== */

function renderSheet() {
  const sheet = $("sheet");
  sheet.innerHTML = "";

  activity.items.forEach(item => {
    const state = getOrInitState(item);

    const card = document.createElement("div");
    card.className = "card";
    card.dataset.itemId = item.id;

    const object = document.createElement("div");
    object.className = "object";

    const img = document.createElement("img");
    img.src = item.image;
    img.alt = item.word;
    object.appendChild(img);

    object.onclick = () => card.classList.toggle("show-word");

    const overlay = document.createElement("div");
    overlay.className = "wordOverlay";
    overlay.textContent = item.word;

    card.ondragover = e => e.preventDefault();
    card.ondrop = e => onDrop(e, item);

    const build = document.createElement("div");
    build.className = "wordBuild";

    if (state.placedSyl) {
      const row = document.createElement("div");
      row.className = "wordRow" + (state.assembled ? " assembled" : "");
      row.style.setProperty("--gap", `${gapForClicks(state.clicks)}px`);

      const sylBtn = document.createElement("div");
      sylBtn.className = "wordSyl";
      sylBtn.textContent = state.placedSyl;

      const rest = document.createElement("div");
      rest.className = "wordRest";
      rest.textContent = state.assembled ? item.rest : `–${item.rest}`;

      sylBtn.onclick = () => {
        if (!state.assembled) {
          playSyllable(state.placedSyl);
          state.clicks++;

          if (state.clicks >= 3) {
            state.assembled = true;
            solved.add(item.id);
            updateProgress();
            if ($("message")) $("message").textContent = "¡Palabra formada! Pulsa 🔊 para escucharla.";
          } else {
            if ($("message")) $("message").textContent = `Intento ${state.clicks}/3: se acerca la palabra…`;
          }

          renderSheet();
        }
      };

      row.appendChild(sylBtn);
      row.appendChild(rest);

      if (state.assembled) {
        const playBtn = document.createElement("div");
        playBtn.className = "wordPlay";
        playBtn.textContent = "🔊";
        playBtn.title = "Escuchar palabra completa";
        playBtn.onclick = e => {
          e.stopPropagation();
          playWord(item);
        };
        row.appendChild(playBtn);
      }

      build.appendChild(row);
    }

    card.append(object, overlay, build);
    sheet.appendChild(card);
  });
}

function renderSyllables() {
  const box = $("syllables");
  box.innerHTML = "";

  // CLAVE: ahora consideramos "usada" una sílaba en cuanto está COLOCADA (placedSyl),
  // no solo cuando assembled=true.
  const usedPlaced = new Set(
    [...itemState.values()]
      .map(s => s.placedSyl)
      .filter(Boolean)
  );

  const syllables = new Set();
  activity.items.forEach(i => i.syllables.forEach(s => syllables.add(s)));

  [...syllables].forEach(syl => {
    if (hideSolvedSyllables && usedPlaced.has(syl)) return;

    const el = document.createElement("div");
    el.className = "syllable";
    el.dataset.syl = syl;
    el.draggable = true;
    el.innerHTML = `<span>${syl}</span><span>▶</span>`;

    el.onclick = () => playSyllable(syl);
    el.ondragstart = e => e.dataTransfer.setData("text/plain", syl);

    box.appendChild(el);
  });
}

function onDrop(e, item) {
  e.preventDefault();
  const syl = e.dataTransfer.getData("text/plain");

  if (!item.syllables.includes(syl)) {
    if ($("message")) $("message").textContent = "Esa sílaba no corresponde a esta imagen.";
    return;
  }

  // Si esa sílaba ya está colocada en otro item, no la permitimos (evita duplicados raros)
  const alreadyUsed = [...itemState.entries()].some(([id, st]) => st.placedSyl === syl && id !== item.id);
  if (alreadyUsed) {
    if ($("message")) $("message").textContent = "Esa sílaba ya está colocada en otra imagen.";
    return;
  }

  const state = getOrInitState(item);
  state.placedSyl = syl;
  state.clicks = 0;
  state.assembled = false;

  if ($("message")) $("message").textContent = "Correcto. Ahora pulsa la sílaba 3 veces para juntar la palabra.";

  renderSheet();
  renderSyllables(); // IMPORTANTE: aquí es donde desaparece si el ajuste está marcado
}

/* ======================
   INIT
   ====================== */

async function init() {
  await loadActivity();
  renderSheet();
  renderSyllables();
  updateProgress();

  $("resetBtn").onclick = () => {
    solved.clear();
    itemState.clear();
    if ($("message")) $("message").textContent = "";
    renderSheet();
    renderSyllables();
    updateProgress();
  };

  const hideCb = $("hideSolvedSyllables");
  if (hideCb) {
    hideSolvedSyllables = !!hideCb.checked;
    hideCb.onchange = e => {
      hideSolvedSyllables = e.target.checked;
      renderSyllables();
    };
  }

  const helpBtn = $("helpBtn");
  if (helpBtn) {
    helpBtn.onclick = showHelp;
  }
}

init();
