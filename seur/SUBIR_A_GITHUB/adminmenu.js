/**
 * Interactive Poll-Button Admin Menu for Super Admin (694311723) in private WhatsApp chat.
 * Uses native WhatsApp single-select Polls (100% reliable on Baileys v7 & WhatsApp Business).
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
  const menuPolls = new Map(); // pollId -> { type, chatJid, options: [...], data }
  const textPrompts = new Map(); // chatJid -> { action, groupId, data, createdAt }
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

  async function sendMenuPoll(chatJid, title, items, meta = {}) {
    // WhatsApp polls allow max 12 options
    const capped = items.slice(0, 12);
    const labels = capped.map((it) => it.label);
    const pollMsg = await sendPrivatePoll(chatJid, title, labels);
    if (pollMsg && pollMsg.key && pollMsg.key.id) {
      menuPolls.set(pollMsg.key.id, {
        chatJid,
        items: capped,
        meta
      });
      if (menuPolls.size > 200) {
        const firstKey = menuPolls.keys().next().value;
        menuPolls.delete(firstKey);
      }
    }
    return pollMsg;
  }

  async function showMainMenu(chatJid) {
    clearPrompt(chatJid);
    const entries = getOrderedGroupEntries();
    const openCount = Object.values(store.escrows || {}).filter((e) =>
      [
        ESCROW_STATUS.WAITING_ADMIN_CONFIRM,
        ESCROW_STATUS.WAITING_PROOF,
        ESCROW_STATUS.TICKET_RECEIVED
      ].includes(e.status)
    ).length;

    await sendMenuPoll(chatJid, "🎛️ MENÚ ADMIN — Toca una opción:", [
      { id: "groups", label: `📋 Gestionar grupos (${entries.length})` },
      { id: "add_group", label: "➕ Añadir bot a un grupo nuevo" },
      { id: "pending_escrows", label: `💳 Compras pendientes (${openCount})` },
      { id: "sales", label: "💰 Ver ventas totales" },
      { id: "search_ig", label: "🔎 Buscar usuario / Instagram" },
      { id: "search_id", label: "📄 Buscar compra por código" },
      { id: "suspicious", label: "🚨 Ver sospechosos" },
      { id: "verify_all", label: "✅ Verificar saludos pendientes" }
    ]);
  }

  async function showGroupsMenu(chatJid) {
    clearPrompt(chatJid);
    const entries = getOrderedGroupEntries();
    if (entries.length === 0) {
      await sendText(chatJid, "ℹ️ No hay ningún grupo registrado todavía.");
      await showMainMenu(chatJid);
      return;
    }

    const items = entries.slice(0, 10).map((e) => {
      const st = e.config.enabled ? "🟢" : "🔴";
      return {
        id: "open_group",
        groupId: e.groupId,
        label: `#${e.index} ${st} ${e.brandName.slice(0, 40)}`
      };
    });
    items.push({ id: "add_group", label: "➕ Añadir grupo nuevo" });
    items.push({ id: "main_menu", label: "⬅️ Volver al menú principal" });

    await sendMenuPoll(chatJid, "📋 Elige un grupo para configurar:", items);
  }

  async function showGroupDetailMenu(chatJid, groupId) {
    clearPrompt(chatJid);
    const entry = getOrderedGroupEntries().find((e) => e.groupId === groupId);
    if (!entry) {
      await sendText(chatJid, "❌ Ese grupo ya no existe en el panel.");
      await showGroupsMenu(chatJid);
      return;
    }

    const { index, config, brandName } = entry;
    const bizums = config.bizumNumbers.length > 0 ? config.bizumNumbers.join(", ") : `${BIZUM_NUMBERS.join(", ")} (por defecto)`;
    const admins = config.admins.length > 0 ? config.admins.map((a) => `+${a}`).join(", ") : "Solo tú";
    const redsysStatus = isRedsysConfigured(config.redsys)
      ? `🟢 FUC ${config.redsys.merchantCode} (${config.redsys.env})`
      : "⚪ Sin configurar";
    const licInfo = config.licenseExpiresAt
      ? `⏳ Hasta ${formatDate(config.licenseExpiresAt)}`
      : "♾️ Ilimitada";

    await sendText(
      chatJid,
      [
        `🎛️ *GRUPO #${index} — ${brandName}*`,
        `• Estado: ${config.enabled ? "🟢 Activo" : "🔴 Desactivado"} · Licencia: ${licInfo}`,
        `• Admins locales: ${admins}`,
        `• Pago: *${config.paymentMethod}* · Comisión: *${Math.round((config.commissionRate ?? 0.1) * 100)}%*`,
        `• Bizums: ${bizums}`,
        `• Redsys: ${redsysStatus}`
      ].join("\n")
    );

    await sendMenuPoll(chatJid, `⚙️ Configurar #${index} ${brandName.slice(0, 30)}:`, [
      { id: "grp_toggle", groupId, label: config.enabled ? "🔴 Desactivar bot en este grupo" : "🟢 Activar bot en este grupo" },
      { id: "grp_license", groupId, label: "⏳ Dar / renovar licencia (días)" },
      { id: "grp_brand", groupId, label: "🏷️ Cambiar nombre / marca" },
      { id: "grp_add_admin", groupId, label: "👮 Añadir admin local" },
      { id: "grp_del_admin", groupId, label: "🚫 Quitar admin local" },
      { id: "grp_bizum", groupId, label: "📱 Configurar números Bizum" },
      { id: "grp_redsys", groupId, label: "🏦 Configurar pasarela Redsys" },
      { id: "grp_paymethod", groupId, label: "💳 Cambiar método de pago" },
      { id: "grp_commission", groupId, label: "💶 Cambiar % comisión" },
      { id: "grp_leave_confirm", groupId, label: "🚪 Sacar bot del grupo" },
      { id: "groups", label: "⬅️ Volver a grupos" }
    ]);
  }

  async function showPendingEscrowsMenu(chatJid) {
    const allOpen = Object.values(store.escrows || {}).filter((e) =>
      [
        ESCROW_STATUS.WAITING_ADMIN_CONFIRM,
        ESCROW_STATUS.WAITING_PROOF,
        ESCROW_STATUS.TICKET_RECEIVED
      ].includes(e.status)
    );

    if (allOpen.length === 0) {
      await sendText(chatJid, "✅ No hay ninguna compra pendiente de Bizum ni de confirmación.");
      await showMainMenu(chatJid);
      return;
    }

    const items = allOpen.slice(0, 10).map((e) => {
      const total = e.pricing ? `${e.pricing.totalEur.toFixed(2)} €` : "-";
      const tag = e.status === ESCROW_STATUS.WAITING_ADMIN_CONFIRM ? "🔍" : "⏳";
      return {
        id: "confirm_escrow",
        escrowId: e.id,
        label: `✅ Confirmar ${e.id} ${tag} (${total} · ${formatParty(e.buyer).slice(0, 18)})`
      };
    });
    items.push({ id: "main_menu", label: "⬅️ Volver al menú principal" });

    await sendMenuPoll(chatJid, "💳 Toca una compra para confirmarla y entregar el PDF:", items);
  }

  async function handlePollVote(pollId, selectedIndex) {
    if (!menuPolls.has(pollId)) return false;
    const ctx = menuPolls.get(pollId);
    menuPolls.delete(pollId);

    const chosen = ctx.items[selectedIndex];
    if (!chosen) return true;
    const chatJid = ctx.chatJid;

    if (chosen.id === "main_menu") {
      await showMainMenu(chatJid);
      return true;
    }

    if (chosen.id === "groups") {
      await showGroupsMenu(chatJid);
      return true;
    }

    if (chosen.id === "open_group") {
      await showGroupDetailMenu(chatJid, chosen.groupId);
      return true;
    }

    if (chosen.id === "add_group") {
      setPrompt(chatJid, { action: "ADD_GROUP" });
      await sendText(
        chatJid,
        "🔗 *Añadir grupo nuevo*\nEnvíame ahora el enlace de invitación de WhatsApp (`https://chat.whatsapp.com/...`).\n_(O escribe `cancelar` para volver al menú)_"
      );
      return true;
    }

    if (chosen.id === "pending_escrows") {
      await showPendingEscrowsMenu(chatJid);
      return true;
    }

    if (chosen.id === "confirm_escrow") {
      const escrow = getEscrowById(store, chosen.escrowId);
      if (!escrow) {
        await sendText(chatJid, `❌ No encontré la compra *${chosen.escrowId}*.`);
      } else {
        escrow.status = ESCROW_STATUS.WAITING_ADMIN_CONFIRM;
        await confirmEscrowPayment(escrow, chatJid);
      }
      await showMainMenu(chatJid);
      return true;
    }

    if (chosen.id === "sales") {
      await sendText(chatJid, formatSalesListText(""));
      await showMainMenu(chatJid);
      return true;
    }

    if (chosen.id === "search_ig") {
      setPrompt(chatJid, { action: "SEARCH_IG" });
      await sendText(chatJid, "🔎 Escribe el *teléfono o nombre* del usuario que quieres consultar.\n_(O escribe `cancelar`)_");
      return true;
    }

    if (chosen.id === "search_id") {
      setPrompt(chatJid, { action: "SEARCH_ID" });
      await sendText(chatJid, "📄 Escribe el *código de la compra* (ej: `CS-1` o `1`).\n_(O escribe `cancelar`)_");
      return true;
    }

    if (chosen.id === "suspicious") {
      const groups = Object.entries(store.groups || {});
      const text = groups.length === 0
        ? "ℹ️ No hay grupos registrados."
        : groups.map(([gId, g]) => `*${getGroupBrandName(store, gId, g.name)}*\n${buildSuspiciousText(gId, g.name || gId)}`).join("\n\n");
      await sendText(chatJid, text);
      await showMainMenu(chatJid);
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
      await sendText(
        chatJid,
        total > 0 ? `✅ Verificados *${total}* miembro(s) pendientes en todos los grupos.` : "ℹ️ No había saludos pendientes."
      );
      await showMainMenu(chatJid);
      return true;
    }

    // Group-specific actions
    const entry = chosen.groupId ? getOrderedGroupEntries().find((e) => e.groupId === chosen.groupId) : null;
    if (!entry) {
      await showGroupsMenu(chatJid);
      return true;
    }

    const { index, groupId, config, brandName } = entry;

    if (chosen.id === "grp_toggle") {
      config.enabled = !config.enabled;
      saveStore(store, { immediate: true });
      await sendText(chatJid, config.enabled ? `🟢 Bot *activado* en *${brandName}*.` : `🔴 Bot *desactivado* en *${brandName}*.`);
      await showGroupDetailMenu(chatJid, groupId);
      return true;
    }

    if (chosen.id === "grp_license") {
      await sendMenuPoll(chatJid, `⏳ Elige duración de licencia para ${brandName.slice(0, 28)}:`, [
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
        await sendText(chatJid, `♾️ Licencia de *${brandName}* establecida como *ilimitada*.`);
      } else {
        const baseTs = config.licenseExpiresAt && config.licenseExpiresAt > Date.now()
          ? config.licenseExpiresAt
          : Date.now();
        config.licenseExpiresAt = baseTs + chosen.days * 24 * 60 * 60 * 1000;
        config.licenseWarnedAt = null;
        config.enabled = true;
        saveStore(store, { immediate: true });
        await sendText(chatJid, `⏳ Licencia de *${brandName}* activa por *+${chosen.days} días* (hasta *${formatDate(config.licenseExpiresAt)}*).`);
      }
      await showGroupDetailMenu(chatJid, groupId);
      return true;
    }

    if (chosen.id === "grp_brand") {
      setPrompt(chatJid, { action: "SET_BRAND", groupId });
      await sendText(chatJid, `🏷️ Escribe el *nuevo nombre / marca* para *#${index} ${brandName}*.\n_(O escribe \`cancelar\`)_`);
      return true;
    }

    if (chosen.id === "grp_add_admin") {
      setPrompt(chatJid, { action: "ADD_ADMIN", groupId });
      await sendText(chatJid, `👮 Escribe el *número de teléfono* al que quieres dar permisos de admin SOLO en *${brandName}*.\n_(Puedes poner varios separados por coma, o \`cancelar\`)_`);
      return true;
    }

    if (chosen.id === "grp_del_admin") {
      if (!config.admins || config.admins.length === 0) {
        await sendText(chatJid, `ℹ️ *${brandName}* no tiene admins locales configurados.`);
        await showGroupDetailMenu(chatJid, groupId);
        return true;
      }
      const items = config.admins.slice(0, 10).map((phone) => ({
        id: "del_admin_phone",
        groupId,
        phone,
        label: `🚫 Quitar +${phone}`
      }));
      items.push({ id: "open_group", groupId, label: "⬅️ Volver al grupo" });
      await sendMenuPoll(chatJid, `🚫 ¿Qué admin quieres quitar de ${brandName.slice(0, 28)}?`, items);
      return true;
    }

    if (chosen.id === "del_admin_phone") {
      config.admins = config.admins.filter((a) => !phonesMatch(a, chosen.phone));
      saveStore(store, { immediate: true });
      await sendText(chatJid, `✅ Admin *+${chosen.phone}* eliminado de *${brandName}*.`);
      await showGroupDetailMenu(chatJid, groupId);
      return true;
    }

    if (chosen.id === "grp_bizum") {
      setPrompt(chatJid, { action: "SET_BIZUM", groupId });
      await sendText(chatJid, `📱 Escribe los *números de Bizum* para *${brandName}* (separados por coma si hay varios, ej: \`612 345 678, 699 888 777\`).\n_(O escribe \`cancelar\`)_`);
      return true;
    }

    if (chosen.id === "grp_redsys") {
      setPrompt(chatJid, { action: "REDSYS_FUC", groupId, data: {} });
      await sendText(chatJid, `🏦 *Configurar Redsys para ${brandName}* (Paso 1/4)\nEnvíame el *FUC / Código de Comercio* (9 dígitos, ej: \`999008881\`).\n_(O escribe \`cancelar\`)_`);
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
      await sendText(
        chatJid,
        `🏦 *Redsys guardado y activado en ${brandName}*\n• FUC: *${d.merchantCode}* · Term: *${config.redsys.terminal}* · Entorno: *${chosen.env}*\n• Clave: \`${maskSecret(d.secretKey)}\` _(cifrada AES-256-GCM)_\n• Webhook: ${getPublicBaseUrl()}/redsys-webhook`
      );
      await showGroupDetailMenu(chatJid, groupId);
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
        await sendText(chatJid, "⚠️ Primero configura la pasarela Redsys en este grupo.");
      } else {
        config.paymentMethod = chosen.mode;
        saveStore(store, { immediate: true });
        await sendText(chatJid, `💳 Método de pago de *${brandName}* cambiado a *${chosen.mode}*.`);
      }
      await showGroupDetailMenu(chatJid, groupId);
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
      await sendText(chatJid, `💶 Comisión de *${brandName}* actualizada al *${Math.round(chosen.rate * 100)}%*.`);
      await showGroupDetailMenu(chatJid, groupId);
      return true;
    }

    if (chosen.id === "grp_leave_confirm") {
      await sendMenuPoll(chatJid, `⚠️ ¿Seguro que quieres sacar al bot de ${brandName.slice(0, 28)}?`, [
        { id: "grp_leave_yes", groupId, label: "🚪 Sí, sacar bot y eliminar grupo" },
        { id: "open_group", groupId, label: "❌ Cancelar" }
      ]);
      return true;
    }

    if (chosen.id === "grp_leave_yes") {
      const sock = getSock();
      let left = false;
      if (sock && getBotStatus() === "ready") {
        try {
          await sock.groupLeave(groupId);
          left = true;
        } catch (_) {}
      }
      delete store.groups[groupId];
      saveStore(store, { immediate: true });
      await sendText(
        chatJid,
        left
          ? `🚪 El bot salió de *${brandName}* y fue eliminado del panel.`
          : `🗑️ Grupo *${brandName}* eliminado del panel.`
      );
      await showGroupsMenu(chatJid);
      return true;
    }

    return true;
  }

  /**
   * Handles a text reply from 694311723 when a guided menu prompt is active.
   * Returns true if consumed by the menu.
   */
  async function handleTextReply(chatJid, rawBody) {
    const body = String(rawBody || "").trim();
    if (!body) return false;
    const lower = body.toLowerCase();

    const prompt = getActivePrompt(chatJid);
    if (prompt) {
      if (lower === "cancelar" || lower === "!cancelar") {
        clearPrompt(chatJid);
        await sendText(chatJid, "❌ Acción cancelada.");
        await showMainMenu(chatJid);
        return true;
      }

      if (prompt.action === "ADD_GROUP") {
        const codeMatch = body.match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/i);
        const inviteCode = codeMatch ? codeMatch[1] : (!body.includes(" ") && body.length >= 15 ? body : "");
        if (!inviteCode) {
          await sendText(chatJid, "❗ Enlace inválido. Pega un enlace `https://chat.whatsapp.com/...` o escribe `cancelar`.");
          return true;
        }
        clearPrompt(chatJid);
        try {
          const sock = getSock();
          const joinedGroupId = await sock.groupAcceptInvite(inviteCode);
          let joinedName = "Nuevo Grupo";
          try {
            const meta = await sock.groupMetadata(joinedGroupId);
            joinedName = meta.subject || joinedName;
          } catch (_) {}
          const g = ensureGroup(store, joinedGroupId, joinedName);
          g.config.enabled = true;
          g.config.brandName = joinedName;
          saveStore(store, { immediate: true });
          await sendText(chatJid, `✅ Bot unido y activado en *${joinedName}*.`);
          await showGroupDetailMenu(chatJid, joinedGroupId);
        } catch (err) {
          await sendText(chatJid, `❌ No pude unirme al grupo: ${err.message || err}`);
          await showMainMenu(chatJid);
        }
        return true;
      }

      if (prompt.action === "SEARCH_IG") {
        clearPrompt(chatJid);
        const found = findUserProfile(store, body, null);
        await sendText(chatJid, found ? formatUserIgCard(found, store) : `❌ No tengo datos guardados de *${body}*.`);
        await showMainMenu(chatJid);
        return true;
      }

      if (prompt.action === "SEARCH_ID") {
        clearPrompt(chatJid);
        const escrow = getEscrowById(store, body);
        if (!escrow) {
          await sendText(chatJid, `❌ No existe ninguna compra con código *${body}*.`);
        } else {
          await sendEscrowFullReport(chatJid, escrow);
        }
        await showMainMenu(chatJid);
        return true;
      }

      const entry = prompt.groupId ? getOrderedGroupEntries().find((e) => e.groupId === prompt.groupId) : null;
      if (!entry) {
        clearPrompt(chatJid);
        await showGroupsMenu(chatJid);
        return true;
      }

      const { groupId, config, brandName } = entry;

      if (prompt.action === "SET_BRAND") {
        clearPrompt(chatJid);
        config.brandName = body;
        saveStore(store, { immediate: true });
        await sendText(chatJid, `🏷️ Marca actualizada a: *${body}*.`);
        await showGroupDetailMenu(chatJid, groupId);
        return true;
      }

      if (prompt.action === "ADD_ADMIN") {
        clearPrompt(chatJid);
        const rawPhones = body.split(/[,\s]+/).filter(Boolean);
        const added = [];
        for (const p of rawPhones) {
          const norm = normalizePhoneWithCountry(p);
          if (norm.length < 9) continue;
          if (!config.admins.some((ex) => phonesMatch(ex, norm))) {
            config.admins.push(norm);
            added.push(`+${norm}`);
          }
        }
        saveStore(store, { immediate: true });
        await sendText(
          chatJid,
          added.length > 0
            ? `👮 Añadido(s) como admin SOLO en *${brandName}*: ${added.join(", ")}.`
            : "ℹ️ No se añadió ningún número nuevo válido."
        );
        await showGroupDetailMenu(chatJid, groupId);
        return true;
      }

      if (prompt.action === "SET_BIZUM") {
        clearPrompt(chatJid);
        const nums = body.split(",").map((s) => s.trim()).filter(Boolean);
        config.bizumNumbers = nums;
        if (config.paymentMethod !== "both") config.paymentMethod = "bizum";
        saveStore(store, { immediate: true });
        await sendText(chatJid, `📱 Bizums actualizados para *${brandName}*: ${nums.join(", ")}.`);
        await showGroupDetailMenu(chatJid, groupId);
        return true;
      }

      if (prompt.action === "REDSYS_FUC") {
        setPrompt(chatJid, { action: "REDSYS_TERMINAL", groupId, data: { merchantCode: body.trim() } });
        await sendText(chatJid, "🏦 (Paso 2/4) Envíame el *Terminal* (ej: `001`).");
        return true;
      }

      if (prompt.action === "REDSYS_TERMINAL") {
        setPrompt(chatJid, {
          action: "REDSYS_KEY",
          groupId,
          data: { ...prompt.data, terminal: body.trim() }
        });
        await sendText(chatJid, "🏦 (Paso 3/4) Envíame la *Clave Secreta SHA-256 en Base64* de Redsys.");
        return true;
      }

      if (prompt.action === "REDSYS_KEY") {
        const keyBytes = Buffer.from(body.trim(), "base64").length;
        if (keyBytes !== 24) {
          await sendText(chatJid, `❌ Clave inválida (debe ser Base64 de 24 bytes, recibidos ${keyBytes}). Envíala de nuevo o escribe \`cancelar\`.`);
          return true;
        }
        const redsysData = { ...prompt.data, secretKey: body.trim() };
        clearPrompt(chatJid);
        await sendMenuPoll(chatJid, "🏦 (Paso 4/4) Elige entorno Redsys:", [
          { id: "set_redsys_env", groupId, env: "prod", redsysData, label: "🟢 Producción (pagos reales)" },
          { id: "set_redsys_env", groupId, env: "test", redsysData, label: "🧪 Pruebas (entorno test)" },
          { id: "open_group", groupId, label: "❌ Cancelar" }
        ]);
        return true;
      }
    }

    // Trigger main button menu easily with "menu", "panel", "admin", "inicio", "!menu", "!panel" (without extra args)
    if (["menu", "menú", "panel", "admin", "inicio", "botones", "!menu", "!panel", "0"].includes(lower)) {
      await showMainMenu(chatJid);
      return true;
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
