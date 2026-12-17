import { apiRequest } from "./auth.js?v=9";

const CATEGORY_LABELS = {
  emblem: "Emblem",
  poster: "Poster Belajar",
  star: "Tanda Bintang",
  entertainment: "Hiburan Edukasi",
};

const LANGUAGE_LABELS = {
  id: "Bahasa Indonesia",
  en: "Bahasa Inggris",
  su: "Basa Sunda",
  all: "Tiga Bahasa",
};

function createRewardSvg(reward) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 80 80");
  svg.setAttribute("width", "76");
  svg.setAttribute("height", "76");
  svg.setAttribute("aria-hidden", "true");

  const accent = reward.accent || "#2948b8";

  if (reward.category === "emblem") {
    const shield = document.createElementNS(ns, "path");
    shield.setAttribute("d", "M40 8 L66 18 V40 C66 56 54 67 40 72 C26 67 14 56 14 40 V18 Z");
    shield.setAttribute("fill", accent);
    const inner = document.createElementNS(ns, "path");
    inner.setAttribute("d", "M40 15 L59 23 V40 C59 52 50 60 40 64 C30 60 21 52 21 40 V23 Z");
    inner.setAttribute("fill", "none");
    inner.setAttribute("stroke", "#ffffff");
    inner.setAttribute("stroke-width", "2.5");
    inner.setAttribute("stroke-opacity", "0.7");
    const label = document.createElementNS(ns, "text");
    label.setAttribute("x", "40");
    label.setAttribute("y", "46");
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("fill", "#ffffff");
    label.setAttribute("font-size", "18");
    label.setAttribute("font-weight", "800");
    label.textContent = reward.symbol || "W";
    svg.append(shield, inner, label);
    return svg;
  }

  if (reward.category === "star") {
    const star = document.createElementNS(ns, "path");
    star.setAttribute(
      "d",
      "M40 10 L48.8 27.8 L68.5 30.7 L54.2 44.6 L57.6 64.2 L40 54.9 L22.4 64.2 L25.8 44.6 L11.5 30.7 L31.2 27.8 Z",
    );
    star.setAttribute("fill", accent);
    star.setAttribute("stroke", "#fef3c7");
    star.setAttribute("stroke-width", "2");
    svg.append(star);
    return svg;
  }

  if (reward.category === "poster") {
    const frame = document.createElementNS(ns, "rect");
    frame.setAttribute("x", "16");
    frame.setAttribute("y", "10");
    frame.setAttribute("width", "48");
    frame.setAttribute("height", "60");
    frame.setAttribute("rx", "6");
    frame.setAttribute("fill", "#ffffff");
    frame.setAttribute("stroke", accent);
    frame.setAttribute("stroke-width", "3");
    const header = document.createElementNS(ns, "rect");
    header.setAttribute("x", "22");
    header.setAttribute("y", "16");
    header.setAttribute("width", "36");
    header.setAttribute("height", "16");
    header.setAttribute("rx", "3");
    header.setAttribute("fill", accent);
    const l1 = document.createElementNS(ns, "rect");
    l1.setAttribute("x", "22");
    l1.setAttribute("y", "39");
    l1.setAttribute("width", "36");
    l1.setAttribute("height", "5");
    l1.setAttribute("rx", "2");
    l1.setAttribute("fill", "#cbd5e1");
    const l2 = document.createElementNS(ns, "rect");
    l2.setAttribute("x", "22");
    l2.setAttribute("y", "49");
    l2.setAttribute("width", "26");
    l2.setAttribute("height", "5");
    l2.setAttribute("rx", "2");
    l2.setAttribute("fill", "#cbd5e1");
    svg.append(frame, header, l1, l2);
    return svg;
  }

  // Entertainment
  const circle = document.createElementNS(ns, "circle");
  circle.setAttribute("cx", "40");
  circle.setAttribute("cy", "40");
  circle.setAttribute("r", "28");
  circle.setAttribute("fill", accent);
  const play = document.createElementNS(ns, "path");
  play.setAttribute("d", "M33 27 L55 40 L33 53 Z");
  play.setAttribute("fill", "#ffffff");
  svg.append(circle, play);
  return svg;
}

export function playCelebrationChime(enabled = true) {
  if (!enabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.08, ctx.currentTime + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.08 + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.08);
      osc.stop(ctx.currentTime + idx * 0.08 + 0.26);
    });
  } catch {
    // Ignore audio errors
  }
}

export function playTurnReminderSound(urgent = false) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = urgent ? [880, 698.46] : [587.33, 880];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.07, ctx.currentTime + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.11 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.11);
      osc.stop(ctx.currentTime + idx * 0.11 + 0.24);
    });
  } catch {
    // Ignore audio errors
  }
}

export function playTileClickSound(enabled = false) {
  if (!enabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.value = 660;
    gain.gain.setValueAtTime(0.04, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.09);
  } catch {
    // Ignore audio errors
  }
}

export function createRewardsController({
  getMoves,
  onStatus,
  onProfileRefresh,
  onNavigateShop,
}) {
  let catalog = [];
  let activeCategory = "all";

  const els = {
    dashGreeting: document.getElementById("dash-greeting"),
    dashSubtitle: document.getElementById("dash-subtitle"),
    dashEmblemSlot: document.getElementById("dash-emblem-slot"),
    kpiAvailable: document.getElementById("kpi-available"),
    kpiTotal: document.getElementById("kpi-total"),
    kpiWords: document.getElementById("kpi-words"),
    kpiLangBreakdown: document.getElementById("kpi-lang-breakdown"),
    kpiRewards: document.getElementById("kpi-rewards"),
    kpiMpStats: document.getElementById("kpi-mp-stats"),
    dashCollection: document.getElementById("dash-collection"),
    dashHistoryCount: document.getElementById("dash-history-count"),
    dashHistoryList: document.getElementById("dash-history-list"),
    dashGotoShop: document.getElementById("dash-goto-shop"),
    shopAvailable: document.getElementById("shop-available-points"),
    shopSpent: document.getElementById("shop-spent-points"),
    shopFilterBar: document.getElementById("shop-filter-bar"),
    shopGrid: document.getElementById("shop-grid"),
    modal: document.getElementById("reward-modal"),
    modalCategory: document.getElementById("modal-category"),
    modalTitle: document.getElementById("modal-title"),
    modalBody: document.getElementById("modal-body"),
    modalClose: document.getElementById("modal-close"),
  };

  if (els.modalClose && els.modal) {
    els.modalClose.addEventListener("click", () => els.modal.close());
  }

  if (els.dashGotoShop) {
    els.dashGotoShop.addEventListener("click", () => onNavigateShop());
  }

  if (els.shopFilterBar) {
    els.shopFilterBar.addEventListener("click", (event) => {
      const btn = event.target.closest("button[data-category]");
      if (!btn) return;
      activeCategory = btn.dataset.category;
      els.shopFilterBar.querySelectorAll("button").forEach((b) => {
        b.classList.toggle("active", b.dataset.category === activeCategory);
      });
      renderShop(lastProfile);
    });
  }

  let lastProfile = null;

  async function loadCatalog() {
    try {
      const data = await apiRequest("/api/rewards");
      catalog = data.catalog ?? [];
      return data;
    } catch {
      return null;
    }
  }

  function openRewardModal(reward) {
    if (!els.modal || !els.modalBody) return;
    els.modalCategory.textContent = `${CATEGORY_LABELS[reward.category] ?? "Koleksi"} · ${LANGUAGE_LABELS[reward.language] ?? ""}`;
    els.modalTitle.textContent = reward.title;
    els.modalBody.replaceChildren();

    const tip = document.createElement("p");
    tip.className = "muted-copy";
    tip.textContent = reward.lessonTip || reward.description;
    els.modalBody.append(tip);

    if (Array.isArray(reward.posterCards)) {
      reward.posterCards.forEach((card) => {
        const box = document.createElement("div");
        box.className = "study-card";
        const strong = document.createElement("strong");
        strong.textContent = card.term;
        const text = document.createElement("span");
        text.textContent = card.example;
        box.append(strong, text);
        els.modalBody.append(box);
      });
    }

    if (Array.isArray(reward.cards)) {
      reward.cards.forEach((card) => {
        const box = document.createElement("div");
        box.className = "study-card";
        const strong = document.createElement("strong");
        strong.textContent = card.title;
        const text = document.createElement("span");
        text.textContent = card.body;
        box.append(strong, text);
        els.modalBody.append(box);
      });
    }

    if (reward.activityType === "quiz" && Array.isArray(reward.quizItems)) {
      let score = 0;
      let answered = 0;
      const scoreInfo = document.createElement("p");
      scoreInfo.className = "reward-cost tabular-nums";
      scoreInfo.textContent = `Skor kuis: 0 / ${reward.quizItems.length}`;
      els.modalBody.append(scoreInfo);

      reward.quizItems.forEach((item, qIdx) => {
        const box = document.createElement("div");
        box.className = "study-card";
        const strong = document.createElement("strong");
        strong.textContent = `${qIdx + 1}. ${item.prompt}`;
        const opts = document.createElement("div");
        opts.className = "quiz-options";

        item.options.forEach((optText, oIdx) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "quiz-option";
          btn.textContent = optText;
          btn.addEventListener("click", () => {
            if (opts.dataset.locked === "1") return;
            opts.dataset.locked = "1";
            answered += 1;
            if (oIdx === item.answerIndex) {
              score += 1;
              btn.classList.add("correct");
              playCelebrationChime(true);
            } else {
              btn.classList.add("wrong");
              opts.children[item.answerIndex]?.classList.add("correct");
            }
            scoreInfo.textContent = `Skor kuis: ${score} / ${reward.quizItems.length} (${answered} terjawab)`;
          });
          opts.append(btn);
        });

        box.append(strong, opts);
        els.modalBody.append(box);
      });
    }

    if (reward.activityType === "sound") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "primary-button";
      btn.textContent = "Putar Nada Kemenangan";
      btn.addEventListener("click", () => playCelebrationChime(true));
      els.modalBody.append(btn);
    }

    els.modal.showModal();
  }

  async function redeemReward(rewardId, buttonEl = null) {
    const prevLabel = buttonEl?.textContent;
    if (buttonEl) {
      buttonEl.disabled = true;
      buttonEl.textContent = "Menukarkan...";
    }
    try {
      const result = await apiRequest("/api/rewards", {
        method: "POST",
        body: JSON.stringify({
          action: "redeem",
          rewardId,
          clientMoves: typeof getMoves === "function" ? getMoves() : [],
        }),
      });
      playCelebrationChime(true);
      onStatus(result.message || "Hadiah berhasil ditukarkan!", false);
      await onProfileRefresh(result.wallet ?? null);
    } catch (error) {
      if (buttonEl) {
        buttonEl.disabled = false;
        buttonEl.textContent = prevLabel || "Tukarkan";
      }
      onStatus(error.message, true);
    }
  }

  async function equipEmblem(rewardId, buttonEl = null) {
    const prevText = buttonEl?.textContent;
    if (buttonEl) {
      buttonEl.disabled = true;
      buttonEl.textContent = "Menyimpan...";
    }
    try {
      const result = await apiRequest("/api/rewards", {
        method: "POST",
        body: JSON.stringify({
          action: "equip",
          rewardId,
          clientMoves: typeof getMoves === "function" ? getMoves() : [],
          clientUnlockedRewards: (lastProfile?.unlockedRewards ?? []).map((r) => r.rewardId),
        }),
      });
      onStatus(
        rewardId === null ? "Emblem dilepas dari profil." : "Emblem profil diperbarui.",
        false,
      );
      await onProfileRefresh(
        result.wallet ?? { equippedEmblem: result.equippedEmblem ?? null },
      );
    } catch (error) {
      if (buttonEl) {
        buttonEl.disabled = false;
        buttonEl.textContent = prevText || "Pasang";
      }
      onStatus(error.message, true);
    }
  }

  function renderDashboard(profile, moves = []) {
    lastProfile = profile;
    if (!profile) return;

    if (els.dashGreeting) {
      els.dashGreeting.textContent = `Halo, ${profile.username}`;
    }
    if (els.kpiAvailable) {
      els.kpiAvailable.textContent = String(profile.availablePoints ?? profile.points ?? 0);
    }
    if (els.kpiTotal) {
      els.kpiTotal.textContent = String(profile.points ?? 0);
    }
    if (els.kpiWords) {
      els.kpiWords.textContent = String(moves.length);
    }

    const counts = { id: 0, en: 0, su: 0 };
    moves.forEach((m) => {
      const lang = String(m.language || "en").toLowerCase();
      if (Object.hasOwn(counts, lang)) counts[lang] += 1;
    });
    if (els.kpiLangBreakdown) {
      els.kpiLangBreakdown.textContent = `ID ${counts.id} · EN ${counts.en} · SU ${counts.su}`;
    }

    const unlockedIds = new Set((profile.unlockedRewards ?? []).map((r) => r.rewardId));
    if (els.kpiRewards) {
      els.kpiRewards.textContent = String(unlockedIds.size);
    }
    if (els.kpiMpStats) {
      els.kpiMpStats.textContent = `${profile.matchesPlayed ?? 0} main · ${profile.multiplayerWins ?? 0} menang`;
    }

    // Equipped emblem box
    if (els.dashEmblemSlot) {
      els.dashEmblemSlot.replaceChildren();
      const label = document.createElement("span");
      label.className = "kpi-label";
      label.textContent = "Emblem Aktif";
      const equipped = catalog.find((item) => item.id === profile.equippedEmblem);
      const val = document.createElement("strong");
      val.textContent = equipped ? equipped.title : "Belum dipasang";
      const sub = document.createElement("span");
      sub.className = "kpi-note";
      sub.textContent = equipped
        ? LANGUAGE_LABELS[equipped.language] ?? ""
        : "Tukar poin untuk emblem pertama";
      els.dashEmblemSlot.append(label, val, sub);
    }

    // Collection Grid
    if (els.dashCollection) {
      els.dashCollection.replaceChildren();
      const ownedRewards = catalog.filter((item) => unlockedIds.has(item.id));
      if (!ownedRewards.length) {
        const empty = document.createElement("p");
        empty.className = "empty-state";
        empty.textContent = "Belum ada hadiah ditukarkan. Kumpulkan poin dan tukar di menu Tukar Poin!";
        els.dashCollection.append(empty);
      } else {
        ownedRewards.forEach((reward) => {
          const card = document.createElement("div");
          card.className = "reward-card";

          const art = document.createElement("div");
          art.className = "reward-art";
          art.append(createRewardSvg(reward));

          const info = document.createElement("div");
          const meta = document.createElement("span");
          meta.className = "reward-meta";
          meta.textContent = `${CATEGORY_LABELS[reward.category]} · ${LANGUAGE_LABELS[reward.language]}`;
          const title = document.createElement("h3");
          title.textContent = reward.title;
          info.append(meta, title);

          const footer = document.createElement("div");
          footer.className = "reward-footer";

          const openBtn = document.createElement("button");
          openBtn.type = "button";
          openBtn.className = "secondary-button";
          openBtn.textContent =
            reward.category === "poster" || reward.category === "entertainment"
              ? "Buka"
              : "Lihat";
          openBtn.addEventListener("click", () => openRewardModal(reward));
          footer.append(openBtn);

          if (reward.category === "emblem") {
            const isEquipped = profile.equippedEmblem === reward.id;
            const eqBtn = document.createElement("button");
            eqBtn.type = "button";
            eqBtn.className = isEquipped ? "secondary-button" : "primary-button";
            eqBtn.textContent = isEquipped ? "Lepas" : "Pasang";
            eqBtn.addEventListener("click", () =>
              equipEmblem(isEquipped ? null : reward.id, eqBtn),
            );
            footer.append(eqBtn);
          }

          card.append(art, info, footer);
          els.dashCollection.append(card);
        });
      }
    }

    // History list
    if (els.dashHistoryCount) {
      els.dashHistoryCount.textContent = `${moves.length} catatan`;
    }
    if (els.dashHistoryList) {
      els.dashHistoryList.replaceChildren();
      if (!moves.length) {
        const empty = document.createElement("li");
        empty.className = "empty-state";
        empty.textContent = "Belum ada catatan bermain.";
        els.dashHistoryList.append(empty);
      } else {
        moves.forEach((move) => {
          const li = document.createElement("li");
          const wordSpan = document.createElement("span");
          wordSpan.className = "history-word";
          wordSpan.textContent = String(move.word ?? "").toUpperCase();

          const date = new Date(move.created_at).toLocaleDateString("id-ID", {
            day: "numeric",
            month: "short",
          });
          const lang = String(move.language || "en").toUpperCase();
          const modeLabel = move.mode === "multiplayer" ? "Multiplayer" : "Solo";

          const metaSpan = document.createElement("span");
          metaSpan.className = "history-meta";
          metaSpan.textContent = `${date} · ${lang} · ${modeLabel}`;

          const pts = document.createElement("strong");
          pts.className = "tabular-nums";
          pts.textContent = `+${move.points}`;

          li.append(wordSpan, metaSpan, pts);
          els.dashHistoryList.append(li);
        });
      }
    }
  }

  function renderShop(profile) {
    lastProfile = profile;
    if (!profile || !els.shopGrid) return;

    const available = profile.availablePoints ?? profile.points ?? 0;
    const spent = profile.spentPoints ?? 0;
    if (els.shopAvailable) els.shopAvailable.textContent = String(available);
    if (els.shopSpent) els.shopSpent.textContent = `${spent} poin sudah ditukar`;

    const unlockedIds = new Set((profile.unlockedRewards ?? []).map((r) => r.rewardId));
    const items =
      activeCategory === "all"
        ? catalog
        : catalog.filter((item) => item.category === activeCategory);

    els.shopGrid.replaceChildren();
    items.forEach((reward) => {
      const owned = unlockedIds.has(reward.id);
      const card = document.createElement("article");
      card.className = "reward-card";

      const art = document.createElement("div");
      art.className = "reward-art";
      art.append(createRewardSvg(reward));

      const body = document.createElement("div");
      const meta = document.createElement("span");
      meta.className = "reward-meta";
      meta.textContent = `${CATEGORY_LABELS[reward.category]} · ${LANGUAGE_LABELS[reward.language]}`;
      const title = document.createElement("h3");
      title.textContent = reward.title;
      const desc = document.createElement("p");
      desc.className = "reward-desc";
      desc.textContent = reward.description;
      body.append(meta, title, desc);

      const footer = document.createElement("div");
      footer.className = "reward-footer";

      const isEquipped = owned && reward.category === "emblem" && profile.equippedEmblem === reward.id;
      const cost = document.createElement("span");
      cost.className = "reward-cost tabular-nums";
      cost.textContent = isEquipped
        ? "Terpasang"
        : owned
          ? "Dimiliki"
          : `${reward.cost} poin`;

      const actions = document.createElement("div");
      actions.className = "reward-actions";

      if (owned) {
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "secondary-button";
        openBtn.textContent =
          reward.category === "poster" || reward.category === "entertainment"
            ? "Buka"
            : "Lihat";
        openBtn.addEventListener("click", () => openRewardModal(reward));
        actions.append(openBtn);

        if (reward.category === "emblem") {
          const eqBtn = document.createElement("button");
          eqBtn.type = "button";
          eqBtn.className = isEquipped ? "secondary-button" : "primary-button";
          eqBtn.textContent = isEquipped ? "Lepas" : "Pasang";
          eqBtn.addEventListener("click", () =>
            equipEmblem(isEquipped ? null : reward.id, eqBtn),
          );
          actions.append(eqBtn);
        }
      } else {
        const redeemBtn = document.createElement("button");
        redeemBtn.type = "button";
        redeemBtn.className = "primary-button";
        redeemBtn.textContent = "Tukarkan";
        redeemBtn.disabled = available < reward.cost;
        redeemBtn.addEventListener("click", () => redeemReward(reward.id, redeemBtn));
        actions.append(redeemBtn);
      }

      footer.append(cost, actions);
      card.append(art, body, footer);
      els.shopGrid.append(card);
    });
  }

  function getCatalogItem(id) {
    return catalog.find((item) => item.id === id) ?? null;
  }

  return {
    loadCatalog,
    renderDashboard,
    renderShop,
    getCatalogItem,
  };
}
