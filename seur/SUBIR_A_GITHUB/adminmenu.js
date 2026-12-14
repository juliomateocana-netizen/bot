/**
 * Single-Message Editable Admin Menu for Super Admin (694311723) in private WhatsApp chat.
 * Instead of sending new polls every time, edits the SAME menu message in place!
 * User simply replies with the option number (1, 2, 3...) or "0" to go back.
 */
function createAdminMenuController({
  store,
  saveStore,
  sendText,
  formatDate,
  formatParty,
  isRedsysConfigured,
  encryptSecret,
  secretSeed,
  getPublicBaseUrl,
  getOrderedGroupEntries,
  normalizePhoneWithCountry,
  phonesMatch,
  maskSecret,
  BIZUM_NUMBERS,
  ESCROW_STATUS,
  getEscrowById,
  confirmEscrowPayment,
  sendEscrowFullReport,
  findUserProfile,
  formatUserIgCard,
  buildSuspiciousText,
  formatSalesListText,
  unlockAllPendingGreetings,
  getSock,
  getBotStatus,
  jidUser,
  phoneToJid,
  ensureGroup,
  getGroupBrandName
}) {
  // Per-chat menu state: { view, groupId, items, prompt, menuMsgKey, updatedAt }
  const sessions = new Map();
  const SESSION_TTL_MS = 15 * 60 * 1000;

  function getSession(chatJid) {
    const s = sessions.get(chatJid);
    if (!s) return null;
    if (Date.now() - s.updatedAt > SESSION_TTL_MS) {
      sessions.delete(chatJid);
      return null;
    }
    return s;
  }

  async function renderInPlace(chatJid, text, statePatch = {}, forceNewMessage = false) {
    const sock = getSock();
    let sess = getSession(chatJid) || { menuMsgKey: null };
    sess = { ...sess, ...statePatch, updatedAt: Date.now() };

    if (!forceNewMessage && sock && sess.menuMsgKey) {
      try {
        await sock.sendMessage(chatJid, { text, edit: sess.menuMsgKey });
        sessions.set(chatJid, sess);
        return;
      } catch (_) {
        // Fallback to sending a fresh message if WhatsApp rejects edit (e.g. >15 min old)
      }
    }

    const sent = await sendText(chatJid, text);
    if (sent && sent.key) {
      sess.menuMsgKey = sent.key;
    }
    sessions.set(chatJid, sess);
  }

  async function showMainMenu(chatJid, notice = "", forceNew = false) {
    const entries = getOrderedGroupEntries();
    const openCount = Object.values(store.escrows || {}).filter((e) =>
      [
        ESCROW_STATUS.WAITING_ADMIN_CONFIRM,
        ESCROW_STATUS.WAITING_PROOF,
        ESCROW_STATUS.TICKET_RECEIVED
      ].includes(e.status)
    ).length;

    const items = [
      { id: "groups", label: `📋 Gestionar grupos (${entries.length})` },
      { id: "add_group", label: "➕ Añadir bot a un grupo nuevo" },
      { id: "pending_escrows", label: `💳 Compras pendientes (${openCount})` },
      { id: "sales", label: "💰 Ver ventas totales" },
      { id: "search_ig", label: "🔎 Buscar usuario / Instagram" },
      { id: "search_id", label: "📄 Buscar compra por código" },
      { id: "suspicious", label: "🚨 Ver sospechosos" },
      { id: "verify_all", label: "✅ Verificar saludos pendientes" }
    ];

    const lines = [
      notice ? `${notice}\n` : null,
      `🎛️ *MENÚ ADMIN* _(responde con el número)_`,
      ``,
      ...items.map((it, i) => `*${i + 1}.* ${it.label}`),
      ``,
      `💡 _Para botones clicables reales, usa \`/panel\` en Telegram (@qrmasabot)._`
    ].filter((x) => x !== null);

    await renderInPlace(chatJid, lines.join("\n"), { view: "MAIN", items, prompt: null, groupId: null }, forceNew);
  }

  async function showGroupsMenu(chatJid, notice = "") {
    const entries = getOrderedGroupEntries();
    if (entries.length === 0) {
      await showMainMenu(chatJid, "ℹ️ No hay ningún grupo registrado todavía.");
      return;
    }

    const items = entries.map((e) => {
      const st = e.config.enabled ? "🟢" : "🔴";
      const lic = e.config.licenseExpiresAt ? ` · ⏳${formatDate(e.config.licenseExpiresAt)}` : "";
      return {
        id: "open_group",
        groupId: e.groupId,
        label: `${st} *${e.brandName}* (${e.config.paymentMethod}${lic})`
      };
    });

    const lines = [
      notice ? `${notice}\n` : null,
      `📋 *TUS GRUPOS* _(responde con el número)_`,
      ``,
      ...items.map((it, i) => `*${i + 1}.* ${it.label}`),
      `*0.* ⬅️ Volver al menú principal`
    ].filter((x) => x !== null);

    await renderInPlace(chatJid, lines.join("\n"), { view: "GROUPS", items, prompt: null, groupId: null });
  }

  async function showGroupDetailMenu(chatJid, groupId, notice = "") {
    const entry = getOrderedGroupEntries().find((e) => e.groupId === groupId);
    if (!entry) {
      await showGroupsMenu(chatJid, "❌ Ese grupo ya no existe.");
      return;
    }

    const { index, config, brandName } = entry;
    const bizums = config.bizumNumbers.length > 0 ? config.bizumNumbers.join(", ") : `${BIZUM_NUMBERS.join(", ")} (defecto)`;
    const admins = config.admins.length > 0 ? config.admins.map((a) => `+${a}`).join(", ") : "Solo tú";
    const redsysStatus = isRedsysConfigured(config.redsys)
      ? `🟢 FUC ${config.redsys.merchantCode} (${config.redsys.env})`
      : "⚪ No";
    const licInfo = config.licenseExpiresAt ? `⏳ ${formatDate(config.licenseExpiresAt)}` : "♾️ Ilimitada";

    const items = [
      { id: "grp_toggle", groupId, label: config.enabled ? "🔴 Desactivar bot aquí" : "🟢 Activar bot aquí" },
      { id: "grp_license", groupId, label: "⏳ Dar / renovar licencia" },
      { id: "grp_brand", groupId, label: "🏷️ Cambiar nombre / marca" },
      { id: "grp_add_admin", groupId, label: "👮 Añadir admin local" },
      { id: "grp_del_admin", groupId, label: "🚫 Quitar admin local" },
      { id: "grp_bizum", groupId, label: "📱 Configurar Bizums" },
      { id: "grp_redsys", groupId, label: "🏦 Configurar Redsys" },
      { id: "grp_paymethod", groupId, label: "💳 Método de pago" },
      { id: "grp_commission", groupId, label: "💶 Comisión %" },
      { id: "grp_leave_confirm", groupId, label: "🚪 Sacar bot del grupo" }
    ];

    const lines = [
      notice ? `${notice}\n` : null,
      `🎛️ *GRUPO #${index} — ${brandName}*`,
      `• Estado: ${config.enabled ? "🟢 Activo" : "🔴 Apagado"} · Licencia: ${licInfo}`,
      `• Admins: ${admins}`,
      `• Pago: *${config.paymentMethod}* · Comisión: *${Math.round((config.commissionRate ?? 0.1) * 100)}%*`,
      `• Bizums: ${bizums} · Redsys: ${redsysStatus}`,
      ``,
      ...items.map((it, i) => `*${i + 1}.* ${it.label}`),
      `*0.* ⬅️ Volver a grupos`
    ].filter((x) => x !== null);

    await renderInPlace(chatJid, lines.join("\n"), { view: "GROUP_DETAIL", items, prompt: null, groupId });
  }

  async function showSubOptions(chatJid, title, items, backAction, groupId = null) {
    const lines = [
      title,
      ``,
      ...items.map((it, i) => `*${i + 1}.* ${it.label}`),
      `*0.* ⬅️ Volver`
    ];
    await renderInPlace(chatJid, lines.join("\n"), { view: "SUB", items, backAction, prompt: null, groupId });
  }

  async function executeItem(chatJid, chosen) {
    if (chosen.id === "groups") {
      await showGroupsMenu(chatJid);
      return;
    }
    if (chosen.id === "open_group") {
      await showGroupDetailMenu(chatJid, chosen.groupId);
      return;
    }
    if (chosen.id === "add_group") {
      await renderInPlace(
        chatJid,
        "🔗 *Añadir grupo nuevo*\nEnvía el enlace `https://chat.whatsapp.com/...`\n_(Escribe `0` para volver)_",
        { view: "PROMPT", prompt: { action: "ADD_GROUP" }, items: [] }
      );
      return;
    }
    if (chosen.id === "pending_escrows") {
      const allOpen = Object.values(store.escrows || {}).filter((e) =>
        [
          ESCROW_STATUS.WAITING_ADMIN_CONFIRM,
          ESCROW_STATUS.WAITING_PROOF,
          ESCROW_STATUS.TICKET_RECEIVED
        ].includes(e.status)
      );
      if (allOpen.length === 0) {
        await showMainMenu(chatJid, "✅ No hay compras pendientes.");
        return;
      }
      const items = allOpen.slice(0, 12).map((e) => ({
        id: "confirm_escrow",
        escrowId: e.id,
        label: `✅ Confirmar *${e.id}* (${e.pricing ? e.pricing.totalEur.toFixed(2) + " €" : "-"} · ${formatParty(e.buyer)})`
      }));
      await showSubOptions(chatJid, "💳 *COMPRAS PENDIENTES* _(responde con el número para confirmar)_", items, "MAIN");
      return;
    }
    if (chosen.id === "confirm_escrow") {
      const escrow = getEscrowById(store, chosen.escrowId);
      if (!escrow) {
        await showMainMenu(chatJid, `❌ No encontré *${chosen.escrowId}*.`);
        return;
      }
      escrow.status = ESCROW_STATUS.WAITING_ADMIN_CONFIRM;
      const ok = await confirmEscrowPayment(escrow, "");
      await showMainMenu(chatJid, ok ? `✅ *${escrow.id}* confirmada y PDF entregado al comprador.` : `❌ No se pudo confirmar *${escrow.id}*.`);
      return;
    }
    if (chosen.id === "sales") {
      await showMainMenu(chatJid, formatSalesListText(""));
      return;
    }
    if (chosen.id === "search_ig") {
      await renderInPlace(
        chatJid,
        "🔎 *Buscar usuario / Instagram*\nEscribe el teléfono o nombre:\n_(Escribe `0` para volver)_",
        { view: "PROMPT", prompt: { action: "SEARCH_IG" }, items: [] }
      );
      return;
    }
    if (chosen.id === "search_id") {
      await renderInPlace(
        chatJid,
        "📄 *Buscar compra por código*\nEscribe el código (ej: `CS-1` o `1`):\n_(Escribe `0` para volver)_",
        { view: "PROMPT", prompt: { action: "SEARCH_ID" }, items: [] }
      );
      return;
    }
    if (chosen.id === "suspicious") {
      const groups = Object.entries(store.groups || {});
      const text = groups.length === 0
        ? "ℹ️ No hay grupos registrados."
        : groups.map(([gId, g]) => `*${getGroupBrandName(store, gId, g.name)}*\n${buildSuspiciousText(gId, g.name || gId)}`).join("\n\n");
      await showMainMenu(chatJid, text);
      return;
    }
    if (chosen.id === "verify_all") {
      let total = 0;
      const sock = getSock();
      for (const groupId of Object.keys(store.groups || {})) {
        const unlocked = unlockAllPendingGreetings(store, groupId);
        total += unlocked.length;
        if (sock && getBotStatus() === "ready") {
          for (const item of unlocked) {
            if (item.welcomeMsg && item.welcomeMsg.key) {
              try {
                const mentionJid = item.welcomeMsg.mentionJid || (item.phone ? phoneToJid(item.phone) : item.lid);
                await sock.sendMessage(groupId, {
                  text: `✅ ¡Bienvenido/a @${jidUser(mentionJid)}!`,
                  mentions: mentionJid ? [mentionJid] : [],
                  edit: item.welcomeMsg.key
                });
              } catch (_) {}
            }
          }
        }
      }
      saveStore(store);
      await showMainMenu(chatJid, total > 0 ? `✅ Verificados *${total}* miembro(s) pendientes.` : "ℹ️ No había saludos pendientes.");
      return;
    }

    // Group-specific actions
    const entry = chosen.groupId ? getOrderedGroupEntries().find((e) => e.groupId === chosen.groupId) : null;
    if (!entry) {
      await showGroupsMenu(chatJid);
      return;
    }
    const { groupId, config, brandName } = entry;

    if (chosen.id === "grp_toggle") {
      config.enabled = !config.enabled;
      saveStore(store, { immediate: true });
      await showGroupDetailMenu(chatJid, groupId, config.enabled ? `🟢 Bot activado en *${brandName}*.` : `🔴 Bot desactivado en *${brandName}*.`);
      return;
    }
    if (chosen.id === "grp_license") {
      await showSubOptions(
        chatJid,
        `⏳ *Licencia para ${brandName}*`,
        [
          { id: "set_lic", groupId, days: 15, label: "+15 días" },
          { id: "set_lic", groupId, days: 30, label: "+30 días (1 mes)" },
          { id: "set_lic", groupId, days: 90, label: "+90 días (3 meses)" },
          { id: "set_lic", groupId, days: 365, label: "+365 días (1 año)" },
          { id: "set_lic", groupId, days: 0, label: "♾️ Ilimitada" }
        ],
        "GROUP_DETAIL",
        groupId
      );
      return;
    }
    if (chosen.id === "set_lic") {
      if (chosen.days === 0) {
        config.licenseExpiresAt = null;
        config.licenseWarnedAt = null;
        config.enabled = true;
        saveStore(store, { immediate: true });
        await showGroupDetailMenu(chatJid, groupId, `♾️ Licencia de *${brandName}* puesta como ilimitada.`);
      } else {
        const baseTs = config.licenseExpiresAt && config.licenseExpiresAt > Date.now() ? config.licenseExpiresAt : Date.now();
        config.licenseExpiresAt = baseTs + chosen.days * 24 * 60 * 60 * 1000;
        config.licenseWarnedAt = null;
        config.enabled = true;
        saveStore(store, { immediate: true });
        await showGroupDetailMenu(chatJid, groupId, `⏳ Licencia activa hasta *${formatDate(config.licenseExpiresAt)}*.`);
      }
      return;
    }
    if (chosen.id === "grp_brand") {
      await renderInPlace(
        chatJid,
        `🏷️ *Cambiar nombre de ${brandName}*\nEscribe el nuevo nombre/marca:\n_(Escribe \`0\` para volver)_`,
        { view: "PROMPT", prompt: { action: "SET_BRAND", groupId }, items: [], groupId }
      );
      return;
    }
    if (chosen.id === "grp_add_admin") {
      await renderInPlace(
        chatJid,
        `👮 *Añadir admin local en ${brandName}*\nEscribe el teléfono (o varios separados por coma):\n_(Escribe \`0\` para volver)_`,
        { view: "PROMPT", prompt: { action: "ADD_ADMIN", groupId }, items: [], groupId }
      );
      return;
    }
    if (chosen.id === "grp_del_admin") {
      if (!config.admins || config.admins.length === 0) {
        await showGroupDetailMenu(chatJid, groupId, "ℹ️ No hay admins locales en este grupo.");
        return;
      }
      const items = config.admins.map((p) => ({ id: "del_admin_phone", groupId, phone: p, label: `🚫 Quitar +${p}` }));
      await showSubOptions(chatJid, `🚫 *Quitar admin en ${brandName}*`, items, "GROUP_DETAIL", groupId);
      return;
    }
    if (chosen.id === "del_admin_phone") {
      config.admins = config.admins.filter((a) => !phonesMatch(a, chosen.phone));
      saveStore(store, { immediate: true });
      await showGroupDetailMenu(chatJid, groupId, `✅ Admin +${chosen.phone} quitado.`);
      return;
    }
    if (chosen.id === "grp_bizum") {
      await renderInPlace(
        chatJid,
        `📱 *Bizums para ${brandName}*\nEscribe los números separados por coma (ej: \`612 345 678, 699 888 777\`):\n_(Escribe \`0\` para volver)_`,
        { view: "PROMPT", prompt: { action: "SET_BIZUM", groupId }, items: [], groupId }
      );
      return;
    }
    if (chosen.id === "grp_redsys") {
      await renderInPlace(
        chatJid,
        `🏦 *Redsys para ${brandName} (Paso 1/4)*\nEnvía el *FUC / Código de Comercio* (9 dígitos):\n_(Escribe \`0\` para volver)_`,
        { view: "PROMPT", prompt: { action: "REDSYS_FUC", groupId, data: {} }, items: [], groupId }
      );
      return;
    }
    if (chosen.id === "set_redsys_env") {
      const d = chosen.redsysData || {};
      config.redsys = {
        merchantCode: d.merchantCode,
        terminal: String(d.terminal || "001").padStart(3, "0"),
        secretKey: encryptSecret(d.secretKey, secretSeed),
        env: chosen.env
      };
      config.paymentMethod = "redsys";
      saveStore(store, { immediate: true });
      await showGroupDetailMenu(chatJid, groupId, `🏦 Redsys guardado (${chosen.env}, clave cifrada AES-256).`);
      return;
    }
    if (chosen.id === "grp_paymethod") {
      await showSubOptions(
        chatJid,
        `💳 *Método de pago para ${brandName}*`,
        [
          { id: "set_pay", groupId, mode: "bizum", label: "📱 Solo Bizum" },
          { id: "set_pay", groupId, mode: "redsys", label: "🏦 Solo Redsys" },
          { id: "set_pay", groupId, mode: "both", label: "📱+🏦 Ambos" }
        ],
        "GROUP_DETAIL",
        groupId
      );
      return;
    }
    if (chosen.id === "set_pay") {
      if ((chosen.mode === "redsys" || chosen.mode === "both") && !isRedsysConfigured(config.redsys)) {
        await showGroupDetailMenu(chatJid, groupId, "⚠️ Configura primero Redsys en este grupo.");
      } else {
        config.paymentMethod = chosen.mode;
        saveStore(store, { immediate: true });
        await showGroupDetailMenu(chatJid, groupId, `💳 Método cambiado a *${chosen.mode}*.`);
      }
      return;
    }
    if (chosen.id === "grp_commission") {
      await showSubOptions(
        chatJid,
        `💶 *Comisión para ${brandName}*`,
        [
          { id: "set_comm", groupId, rate: 0.05, label: "5%" },
          { id: "set_comm", groupId, rate: 0.1, label: "10%" },
          { id: "set_comm", groupId, rate: 0.15, label: "15%" },
          { id: "set_comm", groupId, rate: 0.2, label: "20%" }
        ],
        "GROUP_DETAIL",
        groupId
      );
      return;
    }
    if (chosen.id === "set_comm") {
      config.commissionRate = chosen.rate;
      saveStore(store, { immediate: true });
      await showGroupDetailMenu(chatJid, groupId, `💶 Comisión cambiada al *${Math.round(chosen.rate * 100)}%*.`);
      return;
    }
    if (chosen.id === "grp_leave_confirm") {
      await showSubOptions(
        chatJid,
        `⚠️ *¿Seguro que quieres sacar el bot de ${brandName}?*`,
        [{ id: "grp_leave_yes", groupId, label: "🚪 Sí, sacar bot y eliminar grupo" }],
        "GROUP_DETAIL",
        groupId
      );
      return;
    }
    if (chosen.id === "grp_leave_yes") {
      const sock = getSock();
      if (sock && getBotStatus() === "ready") {
        try { await sock.groupLeave(groupId); } catch (_) {}
      }
      delete store.groups[groupId];
      saveStore(store, { immediate: true });
      await showGroupsMenu(chatJid, `🚪 Bot sacado de *${brandName}*.`);
    }
  }

  async function handlePollVote() {
    return false; // No longer uses polls
  }

  async function handleTextReply(chatJid, rawBody) {
    const body = String(rawBody || "").trim();
    if (!body) return false;
    const lower = body.toLowerCase();

    // Open fresh menu on trigger words
    if (["menu", "menú", "panel", "admin", "inicio", "botones", "!menu", "!panel"].includes(lower)) {
      await showMainMenu(chatJid, "", true);
      return true;
    }

    const sess = getSession(chatJid);
    if (!sess) return false;

    // 1) Active text input prompt
    if (sess.view === "PROMPT" && sess.prompt) {
      if (lower === "0" || lower === "cancelar" || lower === "!cancelar") {
        if (sess.groupId) await showGroupDetailMenu(chatJid, sess.groupId, "❌ Cancelado.");
        else await showMainMenu(chatJid, "❌ Cancelado.");
        return true;
      }

      const p = sess.prompt;
      if (p.action === "ADD_GROUP") {
        const codeMatch = body.match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/i);
        const inviteCode = codeMatch ? codeMatch[1] : (!body.includes(" ") && body.length >= 15 ? body : "");
        if (!inviteCode) {
          await renderInPlace(chatJid, "❗ Enlace inválido. Pega `https://chat.whatsapp.com/...` o escribe `0` para volver.", sess);
          return true;
        }
        try {
          const sock = getSock();
          const joinedGroupId = await sock.groupAcceptInvite(inviteCode);
          let joinedName = "Nuevo Grupo";
          try { joinedName = (await sock.groupMetadata(joinedGroupId)).subject || joinedName; } catch (_) {}
          const g = ensureGroup(store, joinedGroupId, joinedName);
          g.config.enabled = true;
          g.config.brandName = joinedName;
          saveStore(store, { immediate: true });
          await showGroupDetailMenu(chatJid, joinedGroupId, `✅ Bot unido a *${joinedName}*.`);
        } catch (err) {
          await showMainMenu(chatJid, `❌ No pude unirme: ${err.message || err}`);
        }
        return true;
      }
      if (p.action === "SEARCH_IG") {
        const found = findUserProfile(store, body, null);
        await showMainMenu(chatJid, found ? formatUserIgCard(found, store) : `❌ Sin datos de *${body}*.`);
        return true;
      }
      if (p.action === "SEARCH_ID") {
        const escrow = getEscrowById(store, body);
        if (!escrow) {
          await showMainMenu(chatJid, `❌ No existe la compra *${body}*.`);
        } else {
          await sendEscrowFullReport(chatJid, escrow);
          await showMainMenu(chatJid, `✅ Informe de *${escrow.id}* enviado arriba.`, true);
        }
        return true;
      }

      const entry = p.groupId ? getOrderedGroupEntries().find((e) => e.groupId === p.groupId) : null;
      if (!entry) {
        await showGroupsMenu(chatJid);
        return true;
      }
      const { groupId, config, brandName } = entry;

      if (p.action === "SET_BRAND") {
        config.brandName = body;
        saveStore(store, { immediate: true });
        await showGroupDetailMenu(chatJid, groupId, `🏷️ Marca cambiada a *${body}*.`);
        return true;
      }
      if (p.action === "ADD_ADMIN") {
        const added = [];
        for (const raw of body.split(/[,\s]+/).filter(Boolean)) {
          const norm = normalizePhoneWithCountry(raw);
          if (norm.length >= 9 && !config.admins.some((ex) => phonesMatch(ex, norm))) {
            config.admins.push(norm);
            added.push(`+${norm}`);
          }
        }
        saveStore(store, { immediate: true });
        await showGroupDetailMenu(chatJid, groupId, added.length > 0 ? `👮 Añadido(s): ${added.join(", ")}` : "ℹ️ Sin cambios.");
        return true;
      }
      if (p.action === "SET_BIZUM") {
        const nums = body.split(",").map((s) => s.trim()).filter(Boolean);
        config.bizumNumbers = nums;
        if (config.paymentMethod !== "both") config.paymentMethod = "bizum";
        saveStore(store, { immediate: true });
        await showGroupDetailMenu(chatJid, groupId, `📱 Bizums guardados: ${nums.join(", ")}`);
        return true;
      }
      if (p.action === "REDSYS_FUC") {
        await renderInPlace(
          chatJid,
          `🏦 *Redsys ${brandName} (Paso 2/4)*\nEnvía el *Terminal* (ej: \`001\`):\n_(Escribe \`0\` para volver)_`,
          { view: "PROMPT", prompt: { action: "REDSYS_TERMINAL", groupId, data: { merchantCode: body.trim() } }, items: [], groupId }
        );
        return true;
      }
      if (p.action === "REDSYS_TERMINAL") {
        await renderInPlace(
          chatJid,
          `🏦 *Redsys ${brandName} (Paso 3/4)*\nEnvía la *Clave Secreta SHA-256 Base64*:\n_(Escribe \`0\` para volver)_`,
          { view: "PROMPT", prompt: { action: "REDSYS_KEY", groupId, data: { ...p.data, terminal: body.trim() } }, items: [], groupId }
        );
        return true;
      }
      if (p.action === "REDSYS_KEY") {
        if (Buffer.from(body.trim(), "base64").length !== 24) {
          await renderInPlace(chatJid, "❌ Clave Base64 inválida (debe ser 24 bytes). Envíala de nuevo o `0` para volver.", sess);
          return true;
        }
        const redsysData = { ...p.data, secretKey: body.trim() };
        await showSubOptions(
          chatJid,
          `🏦 *Redsys ${brandName} (Paso 4/4)* — Elige entorno:`,
          [
            { id: "set_redsys_env", groupId, env: "prod", redsysData, label: "🟢 Producción (real)" },
            { id: "set_redsys_env", groupId, env: "test", redsysData, label: "🧪 Pruebas (test)" }
          ],
          "GROUP_DETAIL",
          groupId
        );
        return true;
      }
      return false;
    }

    // 2) Numeric menu navigation (edits the SAME message in place!)
    if (/^\d{1,2}$/.test(body)) {
      const num = Number(body);
      if (num === 0) {
        if (sess.view === "GROUPS") { await showMainMenu(chatJid); return true; }
        if (sess.view === "GROUP_DETAIL") { await showGroupsMenu(chatJid); return true; }
        if (sess.view === "SUB") {
          if (sess.backAction === "GROUP_DETAIL" && sess.groupId) await showGroupDetailMenu(chatJid, sess.groupId);
          else await showMainMenu(chatJid);
          return true;
        }
        await showMainMenu(chatJid);
        return true;
      }

      const chosen = sess.items && sess.items[num - 1];
      if (chosen) {
        await executeItem(chatJid, chosen);
        return true;
      }
    }

    return false;
  }

  return {
    showMainMenu,
    handlePollVote,
    handleTextReply
  };
}

module.exports = {
  createAdminMenuController
};
