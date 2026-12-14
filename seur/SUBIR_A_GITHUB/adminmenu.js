/**
 * 1-Click Self-Replacing Poll Admin Menu for Super Admin (694311723) in private WhatsApp chat.
 * Uses native WhatsApp single-select Polls (100% delivered on WhatsApp Business & Baileys v7)
 * and automatically deletes the previous poll message whenever you tap an option,
 * so only ONE clean active poll menu stays in the chat.
 */
function createAdminMenuController({
  store,
  saveStore,
  sendText,
  sendPrivatePoll,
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
  const menuPolls = new Map(); // pollId -> { chatJid, items }
  const activeMsgKeysByChat = new Map(); // chatJid -> [WAMessageKey, ...] (deleted on next transition)
  const textPrompts = new Map(); // chatJid -> { action, groupId, index, data, createdAt }
  const PROMPT_TTL_MS = 10 * 60 * 1000;

  function clearPrompt(chatJid) {
    textPrompts.delete(chatJid);
  }

  function setPrompt(chatJid, promptObj) {
    textPrompts.set(chatJid, { ...promptObj, createdAt: Date.now() });
  }

  function getActivePrompt(chatJid) {
    const p = textPrompts.get(chatJid);
    if (!p) return null;
    if (Date.now() - p.createdAt > PROMPT_TTL_MS) {
      textPrompts.delete(chatJid);
      return null;
    }
    return p;
  }

  async function deletePreviousMenuMessages(chatJid) {
    const sock = getSock();
    const keys = activeMsgKeysByChat.get(chatJid);
    if (!sock || !Array.isArray(keys) || keys.length === 0) return;
    activeMsgKeysByChat.delete(chatJid);
    for (const key of keys) {
      try {
        await sock.sendMessage(chatJid, { delete: key });
      } catch (_) {}
    }
  }

  function trackMenuMessage(chatJid, sentMsg) {
    if (!sentMsg || !sentMsg.key) return;
    const list = activeMsgKeysByChat.get(chatJid) || [];
    list.push(sentMsg.key);
    activeMsgKeysByChat.set(chatJid, list);
  }

  async function sendMenuPoll(chatJid, title, items, headerText = "") {
    await deletePreviousMenuMessages(chatJid);

    if (headerText) {
      const sentInfo = await sendText(chatJid, headerText);
      trackMenuMessage(chatJid, sentInfo);
    }

    const capped = items.slice(0, 12);
    const labels = capped.map((it) => it.label);
    const pollMsg = await sendPrivatePoll(chatJid, title, labels);
    trackMenuMessage(chatJid, pollMsg);

    if (pollMsg && pollMsg.key && pollMsg.key.id) {
      menuPolls.set(pollMsg.key.id, { chatJid, items: capped });
      if (menuPolls.size > 200) {
        const firstKey = menuPolls.keys().next().value;
        menuPolls.delete(firstKey);
      }
    }
    return pollMsg;
  }

  async function sendPromptMessage(chatJid, text, cancelItem) {
    await sendMenuPoll(chatJid, "✍️ Escribe tu respuesta o cancela:", [cancelItem], text);
  }

  async function showMainMenu(chatJid, notice = "") {
    clearPrompt(chatJid);
    const entries = getOrderedGroupEntries();
    const openCount = Object.values(store.escrows || {}).filter((e) =>
      [
        ESCROW_STATUS.WAITING_ADMIN_CONFIRM,
        ESCROW_STATUS.WAITING_PROOF,
        ESCROW_STATUS.TICKET_RECEIVED
      ].includes(e.status)
    ).length;

    await sendMenuPoll(
      chatJid,
      "🎛️ MENÚ ADMIN — Toca una opción:",
      [
        { id: "groups", label: `📋 Gestionar grupos (${entries.length})` },
        { id: "add_group", label: "➕ Añadir bot a un grupo nuevo" },
        { id: "pending_escrows", label: `💳 Compras pendientes (${openCount})` },
        { id: "sales", label: "💰 Ver ventas totales" },
        { id: "search_ig", label: "🔎 Buscar usuario / Instagram" },
        { id: "search_id", label: "📄 Buscar compra por código" },
        { id: "suspicious", label: "🚨 Ver sospechosos" },
        { id: "verify_all", label: "✅ Verificar saludos pendientes" }
      ],
      notice
    );
  }

  async function showGroupsMenu(chatJid, notice = "") {
    clearPrompt(chatJid);
    const entries = getOrderedGroupEntries();
    if (entries.length === 0) {
      await showMainMenu(chatJid, "ℹ️ No hay ningún grupo registrado todavía.");
      return;
    }

    const items = entries.slice(0, 10).map((e) => {
      const st = e.config.enabled ? "🟢" : "🔴";
      return {
        id: "open_group",
        groupId: e.groupId,
        label: `#${e.index} ${st} ${e.brandName.slice(0, 38)}`
      };
    });
    items.push({ id: "add_group", label: "➕ Añadir grupo nuevo" });
    items.push({ id: "main_menu", label: "⬅️ Volver al menú principal" });

    await sendMenuPoll(chatJid, "📋 Elige un grupo para configurar:", items, notice);
  }

  async function showGroupDetailMenu(chatJid, groupId, notice = "") {
    clearPrompt(chatJid);
    const entry = getOrderedGroupEntries().find((e) => e.groupId === groupId);
    if (!entry) {
      await showGroupsMenu(chatJid, "❌ Ese grupo ya no existe en el panel.");
      return;
    }

    const { index, config, brandName } = entry;
    const bizums = config.bizumNumbers.length > 0 ? config.bizumNumbers.join(", ") : `${BIZUM_NUMBERS.join(", ")} (por defecto)`;
    const admins = config.admins.length > 0 ? config.admins.map((a) => `+${a}`).join(", ") : "Solo tú";
    const licInfo = config.licenseExpiresAt ? `⏳ Hasta ${formatDate(config.licenseExpiresAt)}` : "♾️ Ilimitada";
    const welcomeInfo = config.welcomeMessage ? "✅ Personalizada" : "Por defecto";

    const cardText = [
      notice ? `${notice}\n` : null,
      `🎛️ *GRUPO #${index} — ${brandName}*`,
      `• Estado: ${config.enabled ? "🟢 Activo" : "🔴 Desactivado"} · Licencia: ${licInfo}`,
      `• Admins locales: ${admins}`,
      `• Comisión: *${Math.round((config.commissionRate ?? 0.1) * 100)}%* · Bienvenida: ${welcomeInfo}`,
      `• Bizums: ${bizums}`
    ].filter((x) => x !== null).join("\n");

    await sendMenuPoll(
      chatJid,
      `⚙️ Configurar #${index} ${brandName.slice(0, 30)}:`,
      [
        { id: "grp_toggle", groupId, label: config.enabled ? "🔴 Desactivar bot en este grupo" : "🟢 Activar bot en este grupo" },
        { id: "grp_license", groupId, label: "⏳ Dar / renovar licencia (días)" },
        { id: "grp_brand", groupId, label: "🏷️ Cambiar nombre / marca" },
        { id: "grp_welcome", groupId, label: "💬 Bienvenida personalizada" },
        { id: "grp_add_admin", groupId, label: "👮 Añadir admin local" },
        { id: "grp_del_admin", groupId, label: "🚫 Quitar admin local" },
        { id: "grp_bizum", groupId, label: "📱 Configurar números Bizum" },
        { id: "grp_commission", groupId, label: "💶 Cambiar % comisión" },
        { id: "grp_leave_confirm", groupId, label: "🚪 Sacar bot del grupo" },
        { id: "groups", label: "⬅️ Volver a grupos" }
      ],
      cardText
    );
  }

  async function showPendingEscrowsMenu(chatJid, notice = "") {
    clearPrompt(chatJid);
    const allOpen = Object.values(store.escrows || {}).filter((e) =>
      [
        ESCROW_STATUS.WAITING_ADMIN_CONFIRM,
        ESCROW_STATUS.WAITING_PROOF,
        ESCROW_STATUS.TICKET_RECEIVED
      ].includes(e.status)
    );

    if (allOpen.length === 0) {
      await showMainMenu(chatJid, "✅ No hay ninguna compra pendiente.");
      return;
    }

    const items = allOpen.slice(0, 11).map((e) => {
      const total = e.pricing ? `${e.pricing.totalEur.toFixed(2)} €` : "-";
      const tag = e.status === ESCROW_STATUS.WAITING_ADMIN_CONFIRM ? "🔍" : "⏳";
      return {
        id: "confirm_escrow",
        escrowId: e.id,
        label: `✅ Confirmar ${e.id} ${tag} (${total} · ${formatParty(e.buyer).slice(0, 16)})`
      };
    });
    items.push({ id: "main_menu", label: "⬅️ Volver al menú principal" });

    await sendMenuPoll(chatJid, "💳 Toca una compra para confirmar y entregar PDF:", items, notice);
  }

  async function handlePollVote(pollId, selectedIndex) {
    if (!menuPolls.has(pollId)) return false;
    const ctx = menuPolls.get(pollId);
    menuPolls.delete(pollId);

    const chosen = ctx.items[selectedIndex];
    if (!chosen) return true;
    const chatJid = ctx.chatJid;

    if (chosen.id === "main_menu") { await showMainMenu(chatJid); return true; }
    if (chosen.id === "groups") { await showGroupsMenu(chatJid); return true; }
    if (chosen.id === "open_group") { await showGroupDetailMenu(chatJid, chosen.groupId); return true; }
    if (chosen.id === "pending_escrows") { await showPendingEscrowsMenu(chatJid); return true; }

    if (chosen.id === "add_group") {
      setPrompt(chatJid, { action: "ADD_GROUP" });
      await sendPromptMessage(
        chatJid,
        "🔗 *Añadir grupo nuevo*\nEnvía el enlace de invitación (`https://chat.whatsapp.com/...`).",
        { id: "main_menu", label: "❌ Cancelar y volver al menú" }
      );
      return true;
    }

    if (chosen.id === "confirm_escrow") {
      const escrow = getEscrowById(store, chosen.escrowId);
      if (!escrow) {
        await showMainMenu(chatJid, `❌ No encontré la compra *${chosen.escrowId}*.`);
      } else {
        escrow.status = ESCROW_STATUS.WAITING_ADMIN_CONFIRM;
        const ok = await confirmEscrowPayment(escrow, "");
        await showMainMenu(chatJid, ok ? `✅ *${escrow.id}* confirmada y PDF entregado al comprador.` : `❌ No se pudo confirmar *${escrow.id}*.`);
      }
      return true;
    }

    if (chosen.id === "sales") {
      await showMainMenu(chatJid, formatSalesListText(""));
      return true;
    }

    if (chosen.id === "search_ig") {
      setPrompt(chatJid, { action: "SEARCH_IG" });
      await sendPromptMessage(
        chatJid,
        "🔎 *Buscar usuario / Instagram*\nEscribe el teléfono o nombre del usuario:",
        { id: "main_menu", label: "❌ Cancelar" }
      );
      return true;
    }

    if (chosen.id === "search_id") {
      setPrompt(chatJid, { action: "SEARCH_ID" });
      await sendPromptMessage(
        chatJid,
        "📄 *Buscar compra por código*\nEscribe el código (ej: `CS-1` o `1`):",
        { id: "main_menu", label: "❌ Cancelar" }
      );
      return true;
    }

    if (chosen.id === "suspicious") {
      const groups = Object.entries(store.groups || {});
      const text = groups.length === 0
        ? "ℹ️ No hay grupos registrados."
        : groups.map(([gId, g]) => `*${getGroupBrandName(store, gId, g.name)}*\n${buildSuspiciousText(gId, g.name || gId)}`).join("\n\n");
      await showMainMenu(chatJid, text);
      return true;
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
      return true;
    }

    // Group-specific actions
    const entry = chosen.groupId ? getOrderedGroupEntries().find((e) => e.groupId === chosen.groupId) : null;
    if (!entry) {
      await showGroupsMenu(chatJid);
      return true;
    }
    const { groupId, config, brandName } = entry;

    if (chosen.id === "grp_toggle") {
      config.enabled = !config.enabled;
      saveStore(store, { immediate: true });
      await showGroupDetailMenu(chatJid, groupId, config.enabled ? `🟢 Bot activado en *${brandName}*.` : `🔴 Bot desactivado en *${brandName}*.`);
      return true;
    }

    if (chosen.id === "grp_license") {
      await sendMenuPoll(chatJid, `⏳ Licencia para ${brandName.slice(0, 28)}:`, [
        { id: "set_lic", groupId, days: 15, label: "⏳ +15 días" },
        { id: "set_lic", groupId, days: 30, label: "⏳ +30 días (1 mes)" },
        { id: "set_lic", groupId, days: 90, label: "⏳ +90 días (3 meses)" },
        { id: "set_lic", groupId, days: 365, label: "⏳ +365 días (1 año)" },
        { id: "set_lic", groupId, days: 0, label: "♾️ Licencia ilimitada" },
        { id: "open_group", groupId, label: "⬅️ Volver al grupo" }
      ]);
      return true;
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
      return true;
    }

    if (chosen.id === "grp_brand") {
      setPrompt(chatJid, { action: "SET_BRAND", groupId });
      await sendPromptMessage(chatJid, `🏷️ Escribe el *nuevo nombre / marca* para *${brandName}*:`, { id: "open_group", groupId, label: "❌ Cancelar" });
      return true;
    }

    if (chosen.id === "grp_welcome") {
      setPrompt(chatJid, { action: "SET_WELCOME", groupId });
      await sendPromptMessage(
        chatJid,
        `💬 Escribe el *mensaje de bienvenida* para *${brandName}* (usa \`@user\` donde quieras mencionar al nuevo miembro, o escribe \`defecto\` para volver al mensaje normal):`,
        { id: "open_group", groupId, label: "❌ Cancelar" }
      );
      return true;
    }

    if (chosen.id === "grp_add_admin") {
      setPrompt(chatJid, { action: "ADD_ADMIN", groupId });
      await sendPromptMessage(chatJid, `👮 Escribe el *teléfono* para dar permisos de admin SOLO en *${brandName}* (varios separados por coma):`, { id: "open_group", groupId, label: "❌ Cancelar" });
      return true;
    }

    if (chosen.id === "grp_del_admin") {
      if (!config.admins || config.admins.length === 0) {
        await showGroupDetailMenu(chatJid, groupId, "ℹ️ Este grupo no tiene admins locales.");
        return true;
      }
      const items = config.admins.slice(0, 11).map((phone) => ({
        id: "del_admin_phone",
        groupId,
        phone,
        label: `🚫 Quitar +${phone}`
      }));
      items.push({ id: "open_group", groupId, label: "⬅️ Volver al grupo" });
      await sendMenuPoll(chatJid, `🚫 ¿Qué admin quitar de ${brandName.slice(0, 26)}?`, items);
      return true;
    }

    if (chosen.id === "del_admin_phone") {
      config.admins = config.admins.filter((a) => !phonesMatch(a, chosen.phone));
      saveStore(store, { immediate: true });
      await showGroupDetailMenu(chatJid, groupId, `✅ Admin +${chosen.phone} eliminado.`);
      return true;
    }

    if (chosen.id === "grp_bizum") {
      setPrompt(chatJid, { action: "SET_BIZUM", groupId });
      await sendPromptMessage(chatJid, `📱 Escribe los *números Bizum* para *${brandName}* (ej: \`612 345 678, 699 888 777\`):`, { id: "open_group", groupId, label: "❌ Cancelar" });
      return true;
    }

    if (chosen.id === "grp_redsys") {
      setPrompt(chatJid, { action: "REDSYS_FUC", groupId, data: {} });
      await sendPromptMessage(chatJid, `🏦 *Redsys ${brandName} (Paso 1/4)*\nEscribe el *FUC / Código de Comercio* (9 dígitos):`, { id: "open_group", groupId, label: "❌ Cancelar" });
      return true;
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
      return true;
    }

    if (chosen.id === "grp_paymethod") {
      await sendMenuPoll(chatJid, `💳 Método de pago para ${brandName.slice(0, 28)}:`, [
        { id: "set_pay", groupId, mode: "bizum", label: "📱 Solo Bizum" },
        { id: "set_pay", groupId, mode: "redsys", label: "🏦 Solo Redsys (tarjeta)" },
        { id: "set_pay", groupId, mode: "both", label: "📱+🏦 Ambos (Bizum + Redsys)" },
        { id: "open_group", groupId, label: "⬅️ Volver al grupo" }
      ]);
      return true;
    }

    if (chosen.id === "set_pay") {
      if ((chosen.mode === "redsys" || chosen.mode === "both") && !isRedsysConfigured(config.redsys)) {
        await showGroupDetailMenu(chatJid, groupId, "⚠️ Primero configura la pasarela Redsys en este grupo.");
      } else {
        config.paymentMethod = chosen.mode;
        saveStore(store, { immediate: true });
        await showGroupDetailMenu(chatJid, groupId, `💳 Método cambiado a *${chosen.mode}*.`);
      }
      return true;
    }

    if (chosen.id === "grp_commission") {
      await sendMenuPoll(chatJid, `💶 Comisión de gestión para ${brandName.slice(0, 28)}:`, [
        { id: "set_comm", groupId, rate: 0.05, label: "5%" },
        { id: "set_comm", groupId, rate: 0.1, label: "10% (estándar)" },
        { id: "set_comm", groupId, rate: 0.15, label: "15%" },
        { id: "set_comm", groupId, rate: 0.2, label: "20%" },
        { id: "open_group", groupId, label: "⬅️ Volver al grupo" }
      ]);
      return true;
    }

    if (chosen.id === "set_comm") {
      config.commissionRate = chosen.rate;
      saveStore(store, { immediate: true });
      await showGroupDetailMenu(chatJid, groupId, `💶 Comisión cambiada al *${Math.round(chosen.rate * 100)}%*.`);
      return true;
    }

    if (chosen.id === "grp_leave_confirm") {
      await sendMenuPoll(chatJid, `⚠️ ¿Seguro que quieres sacar el bot de ${brandName.slice(0, 26)}?`, [
        { id: "grp_leave_yes", groupId, label: "🚪 Sí, sacar bot y eliminar grupo" },
        { id: "open_group", groupId, label: "❌ Cancelar" }
      ]);
      return true;
    }

    if (chosen.id === "grp_leave_yes") {
      const sock = getSock();
      if (sock && getBotStatus() === "ready") {
        try { await sock.groupLeave(groupId); } catch (_) {}
      }
      delete store.groups[groupId];
      saveStore(store, { immediate: true });
      await showGroupsMenu(chatJid, `🚪 Bot sacado de *${brandName}*.`);
      return true;
    }

    return true;
  }

  async function handleButtonClick() {
    return false;
  }

  async function handleTextReply(chatJid, rawBody) {
    const body = String(rawBody || "").trim();
    if (!body) return false;
    const lower = body.toLowerCase();

    if (["menu", "menú", "panel", "admin", "inicio", "botones", "!menu", "!panel", "0"].includes(lower)) {
      await showMainMenu(chatJid);
      return true;
    }

    const p = getActivePrompt(chatJid);
    if (!p) return false;

    if (lower === "cancelar" || lower === "!cancelar") {
      clearPrompt(chatJid);
      if (p.groupId) await showGroupDetailMenu(chatJid, p.groupId, "❌ Cancelado.");
      else await showMainMenu(chatJid, "❌ Cancelado.");
      return true;
    }

    if (p.action === "ADD_GROUP") {
      const codeMatch = body.match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/i);
      const inviteCode = codeMatch ? codeMatch[1] : (!body.includes(" ") && body.length >= 15 ? body : "");
      if (!inviteCode) {
        await sendPromptMessage(chatJid, "❗ Enlace inválido. Pega `https://chat.whatsapp.com/...`", { id: "main_menu", label: "❌ Cancelar" });
        return true;
      }
      clearPrompt(chatJid);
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
      clearPrompt(chatJid);
      const found = findUserProfile(store, body, null);
      await showMainMenu(chatJid, found ? formatUserIgCard(found, store) : `❌ Sin datos de *${body}*.`);
      return true;
    }

    if (p.action === "SEARCH_ID") {
      clearPrompt(chatJid);
      const escrow = getEscrowById(store, body);
      if (!escrow) {
        await showMainMenu(chatJid, `❌ No existe la compra *${body}*.`);
      } else {
        await sendEscrowFullReport(chatJid, escrow);
        await showMainMenu(chatJid, `✅ Informe de *${escrow.id}* enviado arriba.`);
      }
      return true;
    }

    const entry = p.groupId ? getOrderedGroupEntries().find((e) => e.groupId === p.groupId) : null;
    if (!entry) {
      clearPrompt(chatJid);
      await showGroupsMenu(chatJid);
      return true;
    }
    const { groupId, config, brandName } = entry;

    if (p.action === "SET_BRAND") {
      clearPrompt(chatJid);
      config.brandName = body;
      saveStore(store, { immediate: true });
      await showGroupDetailMenu(chatJid, groupId, `🏷️ Marca cambiada a *${body}*.`);
      return true;
    }

    if (p.action === "SET_WELCOME") {
      clearPrompt(chatJid);
      config.welcomeMessage = lower === "defecto" || lower === "default" ? "" : body;
      saveStore(store, { immediate: true });
      await showGroupDetailMenu(
        chatJid,
        groupId,
        config.welcomeMessage ? `💬 Bienvenida personalizada guardada.` : `💬 Bienvenida restablecida por defecto.`
      );
      return true;
    }

    if (p.action === "ADD_ADMIN") {
      clearPrompt(chatJid);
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
      clearPrompt(chatJid);
      const nums = body.split(",").map((s) => s.trim()).filter(Boolean);
      config.bizumNumbers = nums;
      if (config.paymentMethod !== "both") config.paymentMethod = "bizum";
      saveStore(store, { immediate: true });
      await showGroupDetailMenu(chatJid, groupId, `📱 Bizums guardados: ${nums.join(", ")}`);
      return true;
    }

    if (p.action === "REDSYS_FUC") {
      setPrompt(chatJid, { action: "REDSYS_TERMINAL", groupId, data: { merchantCode: body.trim() } });
      await sendPromptMessage(chatJid, `🏦 *Redsys ${brandName} (Paso 2/4)*\nEscribe el *Terminal* (ej: \`001\`):`, { id: "open_group", groupId, label: "❌ Cancelar" });
      return true;
    }

    if (p.action === "REDSYS_TERMINAL") {
      setPrompt(chatJid, { action: "REDSYS_KEY", groupId, data: { ...p.data, terminal: body.trim() } });
      await sendPromptMessage(chatJid, `🏦 *Redsys ${brandName} (Paso 3/4)*\nEscribe la *Clave Secreta SHA-256 en Base64*:`, { id: "open_group", groupId, label: "❌ Cancelar" });
      return true;
    }

    if (p.action === "REDSYS_KEY") {
      if (Buffer.from(body.trim(), "base64").length !== 24) {
        await sendPromptMessage(chatJid, "❌ Clave Base64 inválida (debe decodificar a 24 bytes). Envíala de nuevo:", { id: "open_group", groupId, label: "❌ Cancelar" });
        return true;
      }
      const redsysData = { ...p.data, secretKey: body.trim() };
      clearPrompt(chatJid);
      await sendMenuPoll(chatJid, `🏦 Redsys ${brandName.slice(0, 24)} (Paso 4/4):`, [
        { id: "set_redsys_env", groupId, env: "prod", redsysData, label: "🟢 Producción (pagos reales)" },
        { id: "set_redsys_env", groupId, env: "test", redsysData, label: "🧪 Pruebas (entorno test)" },
        { id: "open_group", groupId, label: "❌ Cancelar" }
      ]);
      return true;
    }

    return false;
  }

  return {
    showMainMenu,
    handleButtonClick,
    handlePollVote,
    handleTextReply
  };
}

module.exports = {
  createAdminMenuController
};
