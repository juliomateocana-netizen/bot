/**
 * Native WhatsApp Interactive Reply Buttons Menu (Baileys v7 nativeFlowMessage)
 * for Super Admin (694311723) in private WhatsApp chat.
 * Uses real `quick_reply` buttons + `single_select` option drawers, and auto-deletes
 * the previous menu message so only 1 clean interactive menu stays in chat.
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
  const lastMenuKeyByChat = new Map(); // chatJid -> WAMessageKey (to delete previous menu)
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

  async function sendInteractiveCard(chatJid, { body, footer = "Panel Admin · 694311723", buttons }) {
    const sock = getSock();
    if (!sock || !chatJid) return null;

    // Delete previous menu message so chat stays clean with 1 active menu
    const prevKey = lastMenuKeyByChat.get(chatJid);
    if (prevKey) {
      try {
        await sock.sendMessage(chatJid, { delete: prevKey });
      } catch (_) {}
      lastMenuKeyByChat.delete(chatJid);
    }

    try {
      const sent = await sock.sendMessage(chatJid, {
        interactive: {
          body,
          footer,
          nativeFlow: {
            buttons
          }
        }
      });
      if (sent && sent.key) {
        lastMenuKeyByChat.set(chatJid, sent.key);
      }
      return sent;
    } catch (err) {
      console.error("[ADMIN MENU] Error enviando interactive nativeFlow:", err.message || err);
      const fallback = await sendText(chatJid, body);
      if (fallback && fallback.key) {
        lastMenuKeyByChat.set(chatJid, fallback.key);
      }
      return fallback;
    }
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

    const body = [
      notice ? `${notice}\n` : null,
      `🎛️ *PANEL DE CONTROL*`,
      `• Grupos activos: *${entries.filter((e) => e.config.enabled).length}/${entries.length}*`,
      `• Compras pendientes: *${openCount}*`,
      ``,
      `Pulsa un botón para continuar:`
    ].filter((x) => x !== null).join("\n");

    await sendInteractiveCard(chatJid, {
      body,
      buttons: [
        { type: "quick_reply", id: "m:groups", text: `📋 Grupos (${entries.length})` },
        { type: "quick_reply", id: "m:pending", text: `💳 Pendientes (${openCount})` },
        { type: "quick_reply", id: "m:sales", text: "💰 Ventas" },
        {
          type: "single_select",
          title: "⚙️ Más opciones",
          sections: [
            {
              title: "Gestión y herramientas",
              rows: [
                { title: "➕ Añadir bot a un grupo nuevo", description: "Unir por enlace de WhatsApp", id: "m:add_group" },
                { title: "🔎 Buscar usuario / Instagram", description: "Consultar ficha completa", id: "m:search_ig" },
                { title: "📄 Buscar compra por código", description: "Ver resumen, PDF y Bizum", id: "m:search_id" },
                { title: "🚨 Ver sospechosos", description: "Cuentas con alertas o reportes", id: "m:susp" },
                { title: "✅ Verificar saludos pendientes", description: "Desbloquear miembros nuevos", id: "m:verify_all" }
              ]
            }
          ]
        }
      ]
    });
  }

  async function showGroupsMenu(chatJid, notice = "") {
    clearPrompt(chatJid);
    const entries = getOrderedGroupEntries();
    if (entries.length === 0) {
      await showMainMenu(chatJid, "ℹ️ No hay ningún grupo registrado todavía.");
      return;
    }

    const body = [
      notice ? `${notice}\n` : null,
      `📋 *GESTIÓN DE GRUPOS (${entries.length})*`,
      `Selecciona el grupo que quieres configurar:`
    ].filter((x) => x !== null).join("\n");

    const rows = entries.slice(0, 20).map((e) => {
      const st = e.config.enabled ? "🟢 Activo" : "🔴 Apagado";
      const lic = e.config.licenseExpiresAt ? ` · Hasta ${formatDate(e.config.licenseExpiresAt)}` : " · Ilimitada";
      return {
        title: `#${e.index} ${e.brandName.slice(0, 24)}`,
        description: `${st} · ${e.config.paymentMethod}${lic}`,
        id: `g:open:${e.index}`
      };
    });

    await sendInteractiveCard(chatJid, {
      body,
      buttons: [
        {
          type: "single_select",
          title: "📋 Elegir grupo",
          sections: [{ title: "Tus grupos", rows }]
        },
        { type: "quick_reply", id: "m:add_group", text: "➕ Añadir grupo" },
        { type: "quick_reply", id: "m:main", text: "⬅️ Menú principal" }
      ]
    });
  }

  async function showGroupDetailMenu(chatJid, groupIndex, notice = "") {
    clearPrompt(chatJid);
    const entry = getOrderedGroupEntries().find((e) => e.index === Number(groupIndex));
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
    const licInfo = config.licenseExpiresAt ? `⏳ Hasta ${formatDate(config.licenseExpiresAt)}` : "♾️ Ilimitada";

    const body = [
      notice ? `${notice}\n` : null,
      `🎛️ *GRUPO #${index} — ${brandName}*`,
      `• Estado: ${config.enabled ? "🟢 Activo" : "🔴 Desactivado"}`,
      `• Licencia: ${licInfo}`,
      `• Admins locales: ${admins}`,
      `• Pago: *${config.paymentMethod}* · Comisión: *${Math.round((config.commissionRate ?? 0.1) * 100)}%*`,
      `• Bizums: ${bizums}`,
      `• Redsys: ${redsysStatus}`
    ].filter((x) => x !== null).join("\n");

    await sendInteractiveCard(chatJid, {
      body,
      buttons: [
        {
          type: "quick_reply",
          id: `g:toggle:${index}`,
          text: config.enabled ? "🔴 Desactivar bot" : "🟢 Activar bot"
        },
        { type: "quick_reply", id: `g:licmenu:${index}`, text: "⏳ Licencia" },
        {
          type: "single_select",
          title: "⚙️ Configurar grupo",
          sections: [
            {
              title: `Ajustes de ${brandName.slice(0, 20)}`,
              rows: [
                { title: "🏷️ Cambiar nombre / marca", description: "Adapta el nombre con el que habla el bot", id: `g:brand:${index}` },
                { title: "👮 Añadir admin local", description: "Dar poderes solo en este grupo", id: `g:addadmin:${index}` },
                { title: "🚫 Quitar admin local", description: "Retirar poderes de un número", id: `g:deladmin:${index}` },
                { title: "📱 Configurar Bizums", description: "Números Bizum exclusivos del grupo", id: `g:bizum:${index}` },
                { title: "🏦 Configurar Redsys", description: "FUC, terminal y clave SHA-256", id: `g:redsys:${index}` },
                { title: "💳 Método de pago", description: "Bizum, Redsys o Ambos", id: `g:paymenu:${index}` },
                { title: "💶 Comisión %", description: "Cambiar porcentaje de gestión", id: `g:feemenu:${index}` },
                { title: "🚪 Sacar bot del grupo", description: "Salir de WhatsApp y borrar del panel", id: `g:leaveask:${index}` }
              ]
            }
          ]
        },
        { type: "quick_reply", id: "m:groups", text: "⬅️ Volver a grupos" }
      ]
    });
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

    const body = [
      notice ? `${notice}\n` : null,
      `💳 *COMPRAS PENDIENTES (${allOpen.length})*`,
      `Elige una compra para confirmarla y entregar el PDF al comprador:`
    ].filter((x) => x !== null).join("\n");

    const rows = allOpen.slice(0, 20).map((e) => ({
      title: `✅ Confirmar ${e.id}`,
      description: `${e.pricing ? e.pricing.totalEur.toFixed(2) + " €" : "-"} · ${formatParty(e.buyer)}`,
      id: `e:conf:${e.id}`
    }));

    await sendInteractiveCard(chatJid, {
      body,
      buttons: [
        {
          type: "single_select",
          title: "✅ Confirmar compra",
          sections: [{ title: "Compras abiertas", rows }]
        },
        { type: "quick_reply", id: "m:main", text: "⬅️ Menú principal" }
      ]
    });
  }

  async function handleButtonClick(chatJid, buttonId) {
    const id = String(buttonId || "").trim();
    if (!id) return false;
    const parts = id.split(":");
    const scope = parts[0];
    const action = parts[1];

    if (scope === "m") {
      if (action === "main") { await showMainMenu(chatJid); return true; }
      if (action === "groups") { await showGroupsMenu(chatJid); return true; }
      if (action === "pending") { await showPendingEscrowsMenu(chatJid); return true; }
      if (action === "sales") { await showMainMenu(chatJid, formatSalesListText("")); return true; }
      if (action === "add_group") {
        setPrompt(chatJid, { action: "ADD_GROUP" });
        await sendInteractiveCard(chatJid, {
          body: "🔗 *Añadir grupo nuevo*\nEnvía el enlace de invitación (`https://chat.whatsapp.com/...`).",
          buttons: [{ type: "quick_reply", id: "m:main", text: "❌ Cancelar" }]
        });
        return true;
      }
      if (action === "search_ig") {
        setPrompt(chatJid, { action: "SEARCH_IG" });
        await sendInteractiveCard(chatJid, {
          body: "🔎 *Buscar usuario / Instagram*\nEscribe el teléfono o nombre del usuario:",
          buttons: [{ type: "quick_reply", id: "m:main", text: "❌ Cancelar" }]
        });
        return true;
      }
      if (action === "search_id") {
        setPrompt(chatJid, { action: "SEARCH_ID" });
        await sendInteractiveCard(chatJid, {
          body: "📄 *Buscar compra por código*\nEscribe el código (ej: `CS-1` o `1`):",
          buttons: [{ type: "quick_reply", id: "m:main", text: "❌ Cancelar" }]
        });
        return true;
      }
      if (action === "susp") {
        const groups = Object.entries(store.groups || {});
        const text = groups.length === 0
          ? "ℹ️ No hay grupos registrados."
          : groups.map(([gId, g]) => `*${getGroupBrandName(store, gId, g.name)}*\n${buildSuspiciousText(gId, g.name || gId)}`).join("\n\n");
        await showMainMenu(chatJid, text);
        return true;
      }
      if (action === "verify_all") {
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
      return false;
    }

    if (scope === "e" && action === "conf") {
      const escrowId = parts[2];
      const escrow = getEscrowById(store, escrowId);
      if (!escrow) {
        await showMainMenu(chatJid, `❌ No encontré la compra *${escrowId}*.`);
        return true;
      }
      escrow.status = ESCROW_STATUS.WAITING_ADMIN_CONFIRM;
      const ok = await confirmEscrowPayment(escrow, "");
      await showMainMenu(chatJid, ok ? `✅ *${escrow.id}* confirmada y PDF entregado al comprador.` : `❌ No se pudo confirmar *${escrow.id}*.`);
      return true;
    }

    if (scope === "g") {
      const idx = Number(parts[2]);
      const entry = getOrderedGroupEntries().find((e) => e.index === idx);
      if (!entry) {
        await showGroupsMenu(chatJid, "❌ Grupo no encontrado.");
        return true;
      }
      const { groupId, config, brandName } = entry;

      if (action === "open") { await showGroupDetailMenu(chatJid, idx); return true; }
      if (action === "toggle") {
        config.enabled = !config.enabled;
        saveStore(store, { immediate: true });
        await showGroupDetailMenu(chatJid, idx, config.enabled ? `🟢 Bot activado en *${brandName}*.` : `🔴 Bot desactivado en *${brandName}*.`);
        return true;
      }
      if (action === "licmenu") {
        await sendInteractiveCard(chatJid, {
          body: `⏳ *Licencia para ${brandName}*\nElige cuántos días añadir:`,
          buttons: [
            { type: "quick_reply", id: `g:setlic:${idx}:15`, text: "⏳ +15 días" },
            { type: "quick_reply", id: `g:setlic:${idx}:30`, text: "⏳ +30 días" },
            { type: "quick_reply", id: `g:setlic:${idx}:90`, text: "⏳ +90 días" },
            { type: "quick_reply", id: `g:setlic:${idx}:0`, text: "♾️ Ilimitada" },
            { type: "quick_reply", id: `g:open:${idx}`, text: "⬅️ Volver" }
          ]
        });
        return true;
      }
      if (action === "setlic") {
        const days = Number(parts[3]);
        if (days === 0) {
          config.licenseExpiresAt = null;
          config.licenseWarnedAt = null;
          config.enabled = true;
          saveStore(store, { immediate: true });
          await showGroupDetailMenu(chatJid, idx, `♾️ Licencia de *${brandName}* puesta como ilimitada.`);
        } else {
          const baseTs = config.licenseExpiresAt && config.licenseExpiresAt > Date.now() ? config.licenseExpiresAt : Date.now();
          config.licenseExpiresAt = baseTs + days * 24 * 60 * 60 * 1000;
          config.licenseWarnedAt = null;
          config.enabled = true;
          saveStore(store, { immediate: true });
          await showGroupDetailMenu(chatJid, idx, `⏳ Licencia activa hasta *${formatDate(config.licenseExpiresAt)}*.`);
        }
        return true;
      }
      if (action === "brand") {
        setPrompt(chatJid, { action: "SET_BRAND", groupId, index: idx });
        await sendInteractiveCard(chatJid, {
          body: `🏷️ *Cambiar marca de ${brandName}*\nEscribe el nuevo nombre que usará el bot en este grupo:`,
          buttons: [{ type: "quick_reply", id: `g:open:${idx}`, text: "❌ Cancelar" }]
        });
        return true;
      }
      if (action === "addadmin") {
        setPrompt(chatJid, { action: "ADD_ADMIN", groupId, index: idx });
        await sendInteractiveCard(chatJid, {
          body: `👮 *Añadir admin local en ${brandName}*\nEscribe el teléfono (o varios separados por coma):`,
          buttons: [{ type: "quick_reply", id: `g:open:${idx}`, text: "❌ Cancelar" }]
        });
        return true;
      }
      if (action === "deladmin") {
        if (!config.admins || config.admins.length === 0) {
          await showGroupDetailMenu(chatJid, idx, "ℹ️ Este grupo no tiene admins locales.");
          return true;
        }
        const rows = config.admins.map((p) => ({
          title: `🚫 Quitar +${p}`,
          description: `Retirar permisos en ${brandName}`,
          id: `g:rmadmin:${idx}:${p}`
        }));
        await sendInteractiveCard(chatJid, {
          body: `🚫 *Quitar admin en ${brandName}*`,
          buttons: [
            { type: "single_select", title: "🚫 Elegir admin", sections: [{ title: "Admins locales", rows }] },
            { type: "quick_reply", id: `g:open:${idx}`, text: "⬅️ Volver" }
          ]
        });
        return true;
      }
      if (action === "rmadmin") {
        const phone = parts[3];
        config.admins = config.admins.filter((a) => !phonesMatch(a, phone));
        saveStore(store, { immediate: true });
        await showGroupDetailMenu(chatJid, idx, `✅ Admin +${phone} eliminado.`);
        return true;
      }
      if (action === "bizum") {
        setPrompt(chatJid, { action: "SET_BIZUM", groupId, index: idx });
        await sendInteractiveCard(chatJid, {
          body: `📱 *Configurar Bizums de ${brandName}*\nEscribe los números separados por coma (ej: \`612 345 678, 699 888 777\`):`,
          buttons: [{ type: "quick_reply", id: `g:open:${idx}`, text: "❌ Cancelar" }]
        });
        return true;
      }
      if (action === "redsys") {
        setPrompt(chatJid, { action: "REDSYS_FUC", groupId, index: idx, data: {} });
        await sendInteractiveCard(chatJid, {
          body: `🏦 *Configurar Redsys para ${brandName} (Paso 1/4)*\nEscribe el *FUC / Código de Comercio* (9 dígitos):`,
          buttons: [{ type: "quick_reply", id: `g:open:${idx}`, text: "❌ Cancelar" }]
        });
        return true;
      }
      if (action === "redsysenv") {
        const env = parts[3] === "test" ? "test" : "prod";
        const p = getActivePrompt(chatJid);
        if (!p || !p.data || !p.data.secretKey) {
          await showGroupDetailMenu(chatJid, idx, "⚠️ Sesión de Redsys caducada, inténtalo de nuevo.");
          return true;
        }
        clearPrompt(chatJid);
        config.redsys = {
          merchantCode: p.data.merchantCode,
          terminal: String(p.data.terminal || "001").padStart(3, "0"),
          secretKey: encryptSecret(p.data.secretKey, secretSeed),
          env
        };
        config.paymentMethod = "redsys";
        saveStore(store, { immediate: true });
        await showGroupDetailMenu(chatJid, idx, `🏦 Redsys guardado (${env}, clave cifrada AES-256).`);
        return true;
      }
      if (action === "paymenu") {
        await sendInteractiveCard(chatJid, {
          body: `💳 *Método de pago para ${brandName}*`,
          buttons: [
            { type: "quick_reply", id: `g:setpay:${idx}:bizum`, text: "📱 Solo Bizum" },
            { type: "quick_reply", id: `g:setpay:${idx}:redsys`, text: "🏦 Solo Redsys" },
            { type: "quick_reply", id: `g:setpay:${idx}:both`, text: "📱+🏦 Ambos" },
            { type: "quick_reply", id: `g:open:${idx}`, text: "⬅️ Volver" }
          ]
        });
        return true;
      }
      if (action === "setpay") {
        const mode = parts[3];
        if ((mode === "redsys" || mode === "both") && !isRedsysConfigured(config.redsys)) {
          await showGroupDetailMenu(chatJid, idx, "⚠️ Primero configura la pasarela Redsys en este grupo.");
        } else {
          config.paymentMethod = mode;
          saveStore(store, { immediate: true });
          await showGroupDetailMenu(chatJid, idx, `💳 Método de pago cambiado a *${mode}*.`);
        }
        return true;
      }
      if (action === "feemenu") {
        await sendInteractiveCard(chatJid, {
          body: `💶 *Comisión para ${brandName}*`,
          buttons: [
            { type: "quick_reply", id: `g:setfee:${idx}:5`, text: "5%" },
            { type: "quick_reply", id: `g:setfee:${idx}:10`, text: "10%" },
            { type: "quick_reply", id: `g:setfee:${idx}:15`, text: "15%" },
            { type: "quick_reply", id: `g:setfee:${idx}:20`, text: "20%" },
            { type: "quick_reply", id: `g:open:${idx}`, text: "⬅️ Volver" }
          ]
        });
        return true;
      }
      if (action === "setfee") {
        const pct = Number(parts[3]);
        config.commissionRate = pct / 100;
        saveStore(store, { immediate: true });
        await showGroupDetailMenu(chatJid, idx, `💶 Comisión cambiada al *${pct}%*.`);
        return true;
      }
      if (action === "leaveask") {
        await sendInteractiveCard(chatJid, {
          body: `⚠️ *¿Seguro que quieres sacar al bot de ${brandName}?*`,
          buttons: [
            { type: "quick_reply", id: `g:leaveyes:${idx}`, text: "🚪 Sí, sacar bot" },
            { type: "quick_reply", id: `g:open:${idx}`, text: "❌ Cancelar" }
          ]
        });
        return true;
      }
      if (action === "leaveyes") {
        const sock = getSock();
        if (sock && getBotStatus() === "ready") {
          try { await sock.groupLeave(groupId); } catch (_) {}
        }
        delete store.groups[groupId];
        saveStore(store, { immediate: true });
        await showGroupsMenu(chatJid, `🚪 Bot sacado de *${brandName}*.`);
        return true;
      }
    }

    return false;
  }

  async function handlePollVote() {
    return false;
  }

  async function handleTextReply(chatJid, rawBody) {
    const body = String(rawBody || "").trim();
    if (!body) return false;
    const lower = body.toLowerCase();

    if (["menu", "menú", "panel", "admin", "inicio", "botones", "!menu", "!panel"].includes(lower)) {
      await showMainMenu(chatJid);
      return true;
    }

    const p = getActivePrompt(chatJid);
    if (!p) return false;

    if (lower === "cancelar" || lower === "!cancelar") {
      clearPrompt(chatJid);
      if (p.index) await showGroupDetailMenu(chatJid, p.index, "❌ Cancelado.");
      else await showMainMenu(chatJid, "❌ Cancelado.");
      return true;
    }

    if (p.action === "ADD_GROUP") {
      const codeMatch = body.match(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/i);
      const inviteCode = codeMatch ? codeMatch[1] : (!body.includes(" ") && body.length >= 15 ? body : "");
      if (!inviteCode) {
        await sendInteractiveCard(chatJid, {
          body: "❗ Enlace inválido. Pega `https://chat.whatsapp.com/...`",
          buttons: [{ type: "quick_reply", id: "m:main", text: "❌ Cancelar" }]
        });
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
        const newEntry = getOrderedGroupEntries().find((e) => e.groupId === joinedGroupId);
        if (newEntry) await showGroupDetailMenu(chatJid, newEntry.index, `✅ Bot unido a *${joinedName}*.`);
        else await showGroupsMenu(chatJid, `✅ Bot unido a *${joinedName}*.`);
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
    const { index, config, brandName } = entry;

    if (p.action === "SET_BRAND") {
      clearPrompt(chatJid);
      config.brandName = body;
      saveStore(store, { immediate: true });
      await showGroupDetailMenu(chatJid, index, `🏷️ Marca cambiada a *${body}*.`);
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
      await showGroupDetailMenu(chatJid, index, added.length > 0 ? `👮 Añadido(s): ${added.join(", ")}` : "ℹ️ Sin cambios.");
      return true;
    }

    if (p.action === "SET_BIZUM") {
      clearPrompt(chatJid);
      const nums = body.split(",").map((s) => s.trim()).filter(Boolean);
      config.bizumNumbers = nums;
      if (config.paymentMethod !== "both") config.paymentMethod = "bizum";
      saveStore(store, { immediate: true });
      await showGroupDetailMenu(chatJid, index, `📱 Bizums guardados: ${nums.join(", ")}`);
      return true;
    }

    if (p.action === "REDSYS_FUC") {
      setPrompt(chatJid, { action: "REDSYS_TERMINAL", groupId: entry.groupId, index, data: { merchantCode: body.trim() } });
      await sendInteractiveCard(chatJid, {
        body: `🏦 *Redsys ${brandName} (Paso 2/4)*\nEscribe el *Terminal* (ej: \`001\`):`,
        buttons: [{ type: "quick_reply", id: `g:open:${index}`, text: "❌ Cancelar" }]
      });
      return true;
    }

    if (p.action === "REDSYS_TERMINAL") {
      setPrompt(chatJid, { action: "REDSYS_KEY", groupId: entry.groupId, index, data: { ...p.data, terminal: body.trim() } });
      await sendInteractiveCard(chatJid, {
        body: `🏦 *Redsys ${brandName} (Paso 3/4)*\nEscribe la *Clave Secreta SHA-256 en Base64*:`,
        buttons: [{ type: "quick_reply", id: `g:open:${index}`, text: "❌ Cancelar" }]
      });
      return true;
    }

    if (p.action === "REDSYS_KEY") {
      if (Buffer.from(body.trim(), "base64").length !== 24) {
        await sendInteractiveCard(chatJid, {
          body: "❌ Clave Base64 inválida (debe decodificar a 24 bytes). Envíala de nuevo:",
          buttons: [{ type: "quick_reply", id: `g:open:${index}`, text: "❌ Cancelar" }]
        });
        return true;
      }
      setPrompt(chatJid, { action: "REDSYS_ENV_WAIT", groupId: entry.groupId, index, data: { ...p.data, secretKey: body.trim() } });
      await sendInteractiveCard(chatJid, {
        body: `🏦 *Redsys ${brandName} (Paso 4/4)*\nElige el entorno:`,
        buttons: [
          { type: "quick_reply", id: `g:redsysenv:${index}:prod`, text: "🟢 Producción (real)" },
          { type: "quick_reply", id: `g:redsysenv:${index}:test`, text: "🧪 Pruebas (test)" },
          { type: "quick_reply", id: `g:open:${index}`, text: "❌ Cancelar" }
        ]
      });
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
