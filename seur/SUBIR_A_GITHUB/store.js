const fs = require("fs");
const path = require("path");

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : __dirname;
const DATA_FILE = path.join(DATA_DIR, "data.json");

function createEmptyStore() {
  return {
    groups: {},
    blacklist: {},
    usedTickets: [],
    userProfiles: {},
    salesLog: []
  };
}

function loadStore() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      return createEmptyStore();
    }
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || typeof parsed.groups !== "object") {
      return createEmptyStore();
    }
    return parsed;
  } catch (error) {
    console.error("Error leyendo data.json, iniciando base de datos vacía:", error.message);
    return createEmptyStore();
  }
}

let pendingSaveTimer = null;
let pendingStoreRef = null;

function writeStoreNow(store) {
  if (!store) return;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tempFile = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(store), "utf8");
  fs.renameSync(tempFile, DATA_FILE);
}

function saveStore(store, options = {}) {
  if (!store) return;
  if (options && options.immediate) {
    if (pendingSaveTimer) {
      clearTimeout(pendingSaveTimer);
      pendingSaveTimer = null;
    }
    pendingStoreRef = null;
    writeStoreNow(store);
    return;
  }
  pendingStoreRef = store;
  if (pendingSaveTimer) return;
  pendingSaveTimer = setTimeout(() => {
    pendingSaveTimer = null;
    const toSave = pendingStoreRef;
    pendingStoreRef = null;
    try {
      if (toSave) writeStoreNow(toSave);
    } catch (err) {
      console.error("Error guardando data.json:", err.message || err);
    }
  }, 3000);
}

function flushStore() {
  if (pendingSaveTimer) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  if (pendingStoreRef) {
    const toSave = pendingStoreRef;
    pendingStoreRef = null;
    try {
      writeStoreNow(toSave);
    } catch (err) {
      console.error("Error en flushStore:", err.message || err);
    }
  }
}

function ensureGroup(store, groupId, groupName = "") {
  if (!store.groups[groupId]) {
    store.groups[groupId] = {
      name: groupName,
      members: {},
      invites: {},
      lidToKey: {},
      config: null
    };
  }
  const group = store.groups[groupId];
  if (groupName) group.name = groupName;
  if (!group.members) group.members = {};
  if (!group.invites) group.invites = {};
  if (!group.lidToKey) group.lidToKey = {};
  ensureGroupConfig(store, groupId, groupName);
  return group;
}

function ensureGroupConfig(store, groupId, groupName = "") {
  const group = store.groups[groupId];
  if (!group) return null;
  if (!group.config || typeof group.config !== "object") {
    group.config = {
      enabled: true,
      brandName: groupName || group.name || "",
      admins: [],
      bizumNumbers: [],
      commissionRate: 0.1,
      welcomeMessage: "",
      licenseExpiresAt: null,
      licenseWarnedAt: null,
      addedAt: Date.now()
    };
  }
  const cfg = group.config;
  if (typeof cfg.enabled !== "boolean") cfg.enabled = true;
  if (typeof cfg.brandName !== "string") cfg.brandName = groupName || group.name || "";
  if (!Array.isArray(cfg.admins)) cfg.admins = [];
  if (!Array.isArray(cfg.bizumNumbers)) cfg.bizumNumbers = [];
  if (typeof cfg.commissionRate !== "number" || cfg.commissionRate < 0 || cfg.commissionRate > 0.5) {
    cfg.commissionRate = 0.1;
  }
  if (typeof cfg.welcomeMessage !== "string") cfg.welcomeMessage = "";
  if (cfg.licenseExpiresAt === undefined) cfg.licenseExpiresAt = null;
  if (cfg.licenseWarnedAt === undefined) cfg.licenseWarnedAt = null;
  return cfg;
}

function getGroupBrandName(store, groupId, fallbackName = "") {
  const group = store && store.groups && store.groups[groupId];
  const cfgBrand = group && group.config && group.config.brandName ? group.config.brandName.trim() : "";
  if (cfgBrand) return cfgBrand;
  const gName = group && group.name ? group.name.trim() : "";
  if (gName) return gName;
  return String(fallbackName || "Compra Segura").trim();
}

function phonesMatch(phoneA, phoneB) {
  const a = cleanPhone(phoneA);
  const b = cleanPhone(phoneB);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 9 && b.length >= 9 && (a.endsWith(b) || b.endsWith(a))) return true;
  return false;
}

function getGroupAdminPhones(store, groupId) {
  const group = store && store.groups && store.groups[groupId];
  if (!group || !group.config || !Array.isArray(group.config.admins)) return [];
  return group.config.admins.map((p) => cleanPhone(p)).filter(Boolean);
}

function isPhoneGroupAdmin(store, groupId, phone) {
  const clean = cleanPhone(phone);
  if (!clean) return false;
  const admins = getGroupAdminPhones(store, groupId);
  return admins.some((a) => phonesMatch(a, clean));
}

function getGroupsManagedByPhone(store, phone) {
  const clean = cleanPhone(phone);
  if (!clean || !store || !store.groups) return [];
  const managed = [];
  for (const [groupId, group] of Object.entries(store.groups)) {
    if (!group || !group.config || !Array.isArray(group.config.admins)) continue;
    if (group.config.admins.some((a) => phonesMatch(a, clean))) {
      managed.push(groupId);
    }
  }
  return managed;
}

function ensureSalesLog(store) {
  if (!Array.isArray(store.salesLog)) {
    store.salesLog = [];
  }
  return store.salesLog;
}

function recordSaleLog(store, saleEntry) {
  if (!store || !saleEntry || !saleEntry.id) return false;
  const list = ensureSalesLog(store);
  if (list.some((s) => s && s.id === saleEntry.id)) return false;
  list.push({
    id: saleEntry.id,
    groupId: saleEntry.groupId || "",
    groupName: saleEntry.groupName || "Grupo",
    buyer: saleEntry.buyer || "",
    seller: saleEntry.seller || "",
    quantity: Math.max(1, Number(saleEntry.quantity) || 1),
    basePriceEur: Number(saleEntry.basePriceEur) || 0,
    feeEur: Number(saleEntry.feeEur) || 0,
    totalEur: Number(saleEntry.totalEur) || 0,
    paymentMethod: saleEntry.paymentMethod || "Bizum",
    eventName: saleEntry.eventName || "",
    eventDate: saleEntry.eventDate || "",
    completedAt: saleEntry.completedAt || Date.now()
  });
  return true;
}

function getSalesLog(store, filterQuery = "") {
  const list = ensureSalesLog(store);
  const q = String(filterQuery || "").trim().toLowerCase();
  if (!q) return list;
  return list.filter(
    (s) =>
      s &&
      (String(s.groupName || "").toLowerCase().includes(q) ||
        String(s.id || "").toLowerCase().includes(q) ||
        String(s.eventName || "").toLowerCase().includes(q))
  );
}

function cleanPhone(input) {
  return String(input || "").replace(/\D/g, "");
}

function registerAlias(group, key, lid) {
  if (lid && key && lid !== key) {
    group.lidToKey[lid] = key;
  }
}

function resolveStoredKey(group, candidateKey, lid) {
  if (candidateKey && group.members[candidateKey]) return candidateKey;
  if (candidateKey && group.invites[candidateKey]) return candidateKey;
  if (lid && group.lidToKey[lid]) return group.lidToKey[lid];
  if (candidateKey && group.lidToKey[candidateKey]) return group.lidToKey[candidateKey];
  return candidateKey || lid || null;
}

function normalizeMemberDefaults(member) {
  if (typeof member.messageCount !== "number") member.messageCount = 0;
  if (typeof member.rejoinCount !== "number") member.rejoinCount = 0;
  if (!Array.isArray(member.reports)) member.reports = [];
  if (typeof member.verified !== "boolean") member.verified = false;
  if (typeof member.scamWarnings !== "number") member.scamWarnings = 0;
  if (typeof member.fakeTicketAttempts !== "number") member.fakeTicketAttempts = 0;
  if (typeof member.verifiedGreeting !== "boolean") member.verifiedGreeting = true;
  return member;
}

/**
 * Records or updates a member in a group.
 * If `exactJoin` is true (from a live group_join event), sets/resets joinedAt if they weren't active.
 * If `exactJoin` is false (from initial sync), only initializes if not already recorded.
 */
function upsertMember(store, groupId, groupName, memberInfo, options = {}) {
  const {
    key,
    phone = "",
    lid = "",
    name = ""
  } = memberInfo;
  const {
    timestamp = Date.now(),
    exactJoin = false,
    joinType = "",
    invitedBy = "",
    requireGreeting = false
  } = options;

  if (!key) return null;

  const group = ensureGroup(store, groupId, groupName);
  registerAlias(group, key, lid);

  const existing = group.members[key];
  if (!existing) {
    group.members[key] = normalizeMemberDefaults({
      phone: phone || (/^\d+$/.test(key) ? key : ""),
      lid: lid || "",
      name: name || "",
      joinedAt: timestamp,
      exact: Boolean(exactJoin),
      active: true,
      joinType: joinType || (exactJoin ? "unknown" : "sync"),
      invitedBy: invitedBy || "",
      rejoinCount: 0,
      messageCount: 0,
      reports: [],
      verified: false,
      scamWarnings: 0,
      verifiedGreeting: !requireGreeting
    });
  } else {
    normalizeMemberDefaults(existing);
    if (phone) existing.phone = phone;
    if (lid) existing.lid = lid;
    if (name) existing.name = name;

    if (exactJoin) {
      if (!existing.active) {
        existing.rejoinCount += 1;
        existing.joinedAt = timestamp;
        existing.exact = true;
        if (requireGreeting) existing.verifiedGreeting = false;
      } else if (!existing.exact) {
        existing.joinedAt = timestamp;
        existing.exact = true;
      }
      if (joinType) existing.joinType = joinType;
      if (invitedBy) existing.invitedBy = invitedBy;
      existing.active = true;
      delete existing.leftAt;
    } else if (!existing.active) {
      existing.rejoinCount += 1;
      existing.joinedAt = timestamp;
      existing.exact = false;
      existing.active = true;
      delete existing.leftAt;
    }
  }

  return group.members[key];
}

function markMemberLeft(store, groupId, key, timestamp = Date.now()) {
  const group = store.groups[groupId];
  if (!group) return;
  const resolved = resolveStoredKey(group, key, key);
  if (resolved && group.members[resolved]) {
    group.members[resolved].active = false;
    group.members[resolved].leftAt = timestamp;
  }
}

function recordMessageActivity(store, groupId, groupName, memberInfo, timestamp = Date.now()) {
  if (!memberInfo || !memberInfo.key) return null;
  const member = upsertMember(store, groupId, groupName, memberInfo, {
    timestamp,
    exactJoin: false
  });
  if (!member) return null;
  member.messageCount = (member.messageCount || 0) + 1;
  member.lastMessageAt = timestamp;
  return member;
}

function addReport(store, groupId, groupName, targetInfo, reporterKey, reason = "", timestamp = Date.now()) {
  if (!targetInfo || !targetInfo.key || !reporterKey) return { added: false, total: 0 };
  const member = upsertMember(store, groupId, groupName, targetInfo, {
    timestamp,
    exactJoin: false
  });
  if (!member) return { added: false, total: 0 };

  const cleanReason = String(reason || "Posible estafa").trim().slice(0, 200);
  const existing = member.reports.find((r) => r.by === reporterKey);
  if (existing) {
    existing.reason = cleanReason;
    existing.at = timestamp;
    return { added: false, updated: true, total: member.reports.length };
  }

  member.reports.push({
    by: reporterKey,
    reason: cleanReason,
    at: timestamp
  });
  return { added: true, updated: false, total: member.reports.length };
}

function clearReports(store, groupId, targetKey, targetLid = "") {
  const group = store.groups[groupId];
  if (!group) return 0;
  const resolved = resolveStoredKey(group, targetKey, targetLid);
  if (!resolved || !group.members[resolved]) return 0;
  const member = normalizeMemberDefaults(group.members[resolved]);
  const count = member.reports.length + (member.fakeTicketAttempts > 0 ? 1 : 0);
  member.reports = [];
  member.scamWarnings = 0;
  member.fakeTicketAttempts = 0;
  return count;
}

function recordFakeTicketAttempt(store, groupId, groupName, targetInfo, timestamp = Date.now()) {
  if (!targetInfo || !targetInfo.key) return 0;
  const member = upsertMember(store, groupId, groupName, targetInfo, {
    timestamp,
    exactJoin: false
  });
  if (!member) return 0;
  member.fakeTicketAttempts = (member.fakeTicketAttempts || 0) + 1;
  member.lastFakeTicketAt = timestamp;
  return member.fakeTicketAttempts;
}

function addToBlacklist(store, userInfo, reason = "Falsificación reiterada de entradas", timestamp = Date.now()) {
  if (!store.blacklist || typeof store.blacklist !== "object") {
    store.blacklist = {};
  }
  if (!userInfo || !userInfo.key) return null;
  store.blacklist[userInfo.key] = {
    key: userInfo.key,
    phone: userInfo.phone || "",
    lid: userInfo.lid || "",
    name: userInfo.name || "",
    reason,
    at: timestamp
  };
  return store.blacklist[userInfo.key];
}

function isBlacklisted(store, userInfo) {
  if (!store.blacklist || typeof store.blacklist !== "object" || !userInfo) return null;
  for (const entry of Object.values(store.blacklist)) {
    if (!entry) continue;
    if (userInfo.key && entry.key === userInfo.key) return entry;
    if (userInfo.phone && entry.phone && userInfo.phone === entry.phone) return entry;
    if (userInfo.lid && entry.lid && userInfo.lid === entry.lid) return entry;
  }
  return null;
}

function findPossibleAltOfBlacklisted(store, userInfo) {
  if (!store.blacklist || typeof store.blacklist !== "object" || !userInfo) return null;
  const cleanName = String(userInfo.name || "").trim().toLowerCase();
  if (!cleanName || cleanName.length < 4) return null;
  for (const entry of Object.values(store.blacklist)) {
    if (!entry || !entry.name) continue;
    if (entry.name.trim().toLowerCase() === cleanName) {
      return entry;
    }
  }
  return null;
}

function findDuplicateTicket(store, fingerprint) {
  if (!fingerprint) return null;
  if (!Array.isArray(store.usedTickets)) store.usedTickets = [];
  for (const entry of store.usedTickets) {
    if (!entry) continue;
    if (fingerprint.fileHash && entry.fileHash && fingerprint.fileHash === entry.fileHash) {
      return { reason: "archivo exacto", entry };
    }
    if (fingerprint.textHash && entry.textHash && fingerprint.textHash === entry.textHash) {
      return { reason: "mismos datos/localizador", entry };
    }
    if (
      fingerprint.imagesCombinedHash &&
      entry.imagesCombinedHash &&
      fingerprint.imagesCombinedHash === entry.imagesCombinedHash
    ) {
      return { reason: "mismo QR/imágenes", entry };
    }
  }
  return null;
}

function unlockMemberGreeting(store, userIdentity) {
  if (!store || !store.groups || !userIdentity) return [];
  const unlocked = [];
  const uPhone = cleanPhone(userIdentity.phone || "");
  const uName = String(userIdentity.name || "").trim().toLowerCase();

  for (const [groupId, group] of Object.entries(store.groups)) {
    if (!group || !group.members) continue;
    for (const [mKey, rawMember] of Object.entries(group.members)) {
      if (!rawMember || rawMember.verifiedGreeting !== false) continue;
      const mPhone = cleanPhone(rawMember.phone || "");
      const phoneMatch =
        uPhone &&
        mPhone &&
        (uPhone === mPhone ||
          (uPhone.length >= 9 && mPhone.length >= 9 && (uPhone.endsWith(mPhone) || mPhone.endsWith(uPhone))));

      const matches =
        (userIdentity.key && mKey === userIdentity.key) ||
        phoneMatch ||
        (userIdentity.lid && rawMember.lid && userIdentity.lid === rawMember.lid) ||
        (userIdentity.lid && mKey === userIdentity.lid) ||
        (uName && uName.length >= 3 && rawMember.name && rawMember.name.trim().toLowerCase() === uName);

      if (matches) {
        rawMember.verifiedGreeting = true;
        if (uPhone && !rawMember.phone) rawMember.phone = uPhone;
        if (userIdentity.lid && !rawMember.lid) rawMember.lid = userIdentity.lid;
        if (userIdentity.name && !rawMember.name) rawMember.name = userIdentity.name;

        const welcomeMsg = rawMember.welcomeMsg || null;
        delete rawMember.welcomeMsg;

        unlocked.push({
          groupId,
          groupName: group.name || groupId,
          welcomeMsg
        });
      }
    }
  }

  return unlocked;
}

function unlockAllPendingGreetings(store, groupId) {
  if (!store || !store.groups || !store.groups[groupId]) return [];
  const group = store.groups[groupId];
  if (!group.members) return [];

  const unlocked = [];
  for (const [mKey, rawMember] of Object.entries(group.members)) {
    if (!rawMember || rawMember.verifiedGreeting !== false) continue;
    rawMember.verifiedGreeting = true;
    const welcomeMsg = rawMember.welcomeMsg || null;
    delete rawMember.welcomeMsg;
    unlocked.push({
      key: mKey,
      phone: rawMember.phone || "",
      lid: rawMember.lid || "",
      welcomeMsg
    });
  }
  return unlocked;
}

function ensureUserProfiles(store) {
  if (!store.userProfiles || typeof store.userProfiles !== "object") {
    store.userProfiles = {};
  }
  return store.userProfiles;
}

function updateUserProfile(store, userIdentity, patch = {}) {
  if (!userIdentity || !userIdentity.key) return null;
  const profiles = ensureUserProfiles(store);

  // Try to find existing profile by key, phone, or lid
  let existingKey = null;
  if (profiles[userIdentity.key]) existingKey = userIdentity.key;
  else {
    for (const [k, p] of Object.entries(profiles)) {
      if (!p) continue;
      if (userIdentity.phone && p.phone && userIdentity.phone === p.phone) {
        existingKey = k;
        break;
      }
      if (userIdentity.lid && p.lid && userIdentity.lid === p.lid) {
        existingKey = k;
        break;
      }
    }
  }

  const targetKey = existingKey || userIdentity.key;
  if (!profiles[targetKey]) {
    profiles[targetKey] = {
      key: targetKey,
      phone: userIdentity.phone || "",
      lid: userIdentity.lid || "",
      name: userIdentity.name || "",
      instagram: "",
      device: "",
      firstSeenAt: Date.now(),
      lastSeenAt: Date.now()
    };
  }

  const profile = profiles[targetKey];
  if (userIdentity.phone) profile.phone = userIdentity.phone;
  if (userIdentity.lid) profile.lid = userIdentity.lid;
  if (userIdentity.name) profile.name = userIdentity.name;
  if (patch.instagram) profile.instagram = patch.instagram;
  if (patch.device && patch.device !== "unknown") profile.device = patch.device;
  if (patch.greetedAt) profile.greetedAt = patch.greetedAt;
  profile.lastSeenAt = Date.now();

  return profile;
}

function findUserProfile(store, query, mentionedIdentity = null) {
  const profiles = ensureUserProfiles(store);
  const allProfiles = Object.values(profiles).filter(Boolean);

  // Also index group members as fallback if they never texted privately
  const groupMemberMatches = [];
  for (const group of Object.values(store.groups || {})) {
    if (!group || !group.members) continue;
    for (const [mKey, m] of Object.entries(group.members)) {
      if (!m) continue;
      groupMemberMatches.push({
        key: mKey,
        phone: m.phone || "",
        lid: m.lid || "",
        name: m.name || "",
        joinedAt: m.joinedAt,
        messageCount: m.messageCount || 0,
        reports: Array.isArray(m.reports) ? m.reports.length : 0,
        fakeTicketAttempts: m.fakeTicketAttempts || 0,
        verified: Boolean(m.verified),
        verifiedGreeting: m.verifiedGreeting !== false,
        rejoinCount: m.rejoinCount || 0
      });
    }
  }

  const findMemberStats = (identity) => {
    return groupMemberMatches.find(
      (m) =>
        (identity.key && m.key === identity.key) ||
        (identity.phone && m.phone && identity.phone === m.phone) ||
        (identity.lid && m.lid && identity.lid === m.lid)
    ) || null;
  };

  // 1) Match by mentionedIdentity
  if (mentionedIdentity && mentionedIdentity.key) {
    const prof = allProfiles.find(
      (p) =>
        p.key === mentionedIdentity.key ||
        (mentionedIdentity.phone && p.phone === mentionedIdentity.phone) ||
        (mentionedIdentity.lid && p.lid === mentionedIdentity.lid)
    );
    const stats = findMemberStats(mentionedIdentity);
    if (prof || stats) {
      return { profile: prof || { ...mentionedIdentity, instagram: "", device: "" }, stats };
    }
  }

  // 2) Match by phone digits or name substring
  const digits = cleanPhone(query);
  const qLower = String(query || "").replace(/^@/, "").trim().toLowerCase();

  const matchesQuery = (obj) => {
    if (digits && digits.length >= 5 && obj.phone) {
      if (obj.phone === digits || obj.phone.endsWith(digits) || digits.endsWith(obj.phone)) {
        return true;
      }
    }
    if (qLower && qLower.length >= 2) {
      if (obj.name && obj.name.toLowerCase().includes(qLower)) return true;
      if (obj.instagram && obj.instagram.toLowerCase().includes(qLower)) return true;
    }
    return false;
  };

  const profMatch = allProfiles.find(matchesQuery);
  if (profMatch) {
    return { profile: profMatch, stats: findMemberStats(profMatch) };
  }

  const memberMatch = groupMemberMatches.find(matchesQuery);
  if (memberMatch) {
    return { profile: { ...memberMatch, instagram: "", device: "" }, stats: memberMatch };
  }

  return null;
}

function registerUsedTicket(store, fingerprint, info = {}) {
  if (!fingerprint || !fingerprint.fileHash) return null;
  if (!Array.isArray(store.usedTickets)) store.usedTickets = [];
  const record = {
    fileHash: fingerprint.fileHash,
    textHash: fingerprint.textHash || "",
    imagesCombinedHash: fingerprint.imagesCombinedHash || "",
    escrowId: info.escrowId || "",
    sellerKey: info.sellerKey || "",
    sellerPhone: info.sellerPhone || "",
    registeredAt: Date.now()
  };
  store.usedTickets.push(record);
  return record;
}

function setMemberVerified(store, groupId, groupName, targetInfo, verified, adminKey = "", timestamp = Date.now()) {
  const member = upsertMember(store, groupId, groupName, targetInfo, {
    timestamp,
    exactJoin: false
  });
  if (!member) return null;
  member.verified = Boolean(verified);
  if (member.verified) {
    member.verifiedBy = adminKey;
    member.verifiedAt = timestamp;
  } else {
    delete member.verifiedBy;
    delete member.verifiedAt;
  }
  return member;
}

function recordInvite(store, groupId, groupName, inviterInfo, invitedKey, timestamp = Date.now()) {
  if (!inviterInfo || !inviterInfo.key || !invitedKey) return false;
  if (inviterInfo.key === invitedKey) return false;

  const group = ensureGroup(store, groupId, groupName);
  registerAlias(group, inviterInfo.key, inviterInfo.lid);

  const inviterKey = resolveStoredKey(group, inviterInfo.key, inviterInfo.lid) || inviterInfo.key;
  if (!group.invites[inviterKey]) {
    group.invites[inviterKey] = {
      invited: []
    };
  }

  const list = group.invites[inviterKey].invited;
  const alreadyInvited = list.some((entry) => entry.key === invitedKey);
  if (!alreadyInvited) {
    list.push({
      key: invitedKey,
      at: timestamp
    });
    return true;
  }
  return false;
}

function getInviteCount(store, groupId, userKey, userLid = "") {
  const group = store.groups[groupId];
  if (!group) return 0;

  const keysToCheck = new Set();
  if (userKey) keysToCheck.add(userKey);
  if (userLid) keysToCheck.add(userLid);
  if (userLid && group.lidToKey[userLid]) keysToCheck.add(group.lidToKey[userLid]);
  if (userKey && group.lidToKey[userKey]) keysToCheck.add(group.lidToKey[userKey]);

  const uniqueInvited = new Set();
  for (const key of keysToCheck) {
    const record = group.invites[key];
    if (record && Array.isArray(record.invited)) {
      for (const item of record.invited) {
        uniqueInvited.add(item.key);
      }
    }
  }
  return uniqueInvited.size;
}

function formatDuration(ms) {
  if (ms < 60 * 1000) {
    return "menos de 1 minuto";
  }

  const totalMinutes = Math.floor(ms / (60 * 1000));
  const totalHours = Math.floor(totalMinutes / 60);
  const totalDays = Math.floor(totalHours / 24);

  const years = Math.floor(totalDays / 365);
  const remainingDaysAfterYears = totalDays % 365;
  const months = Math.floor(remainingDaysAfterYears / 30);
  const days = remainingDaysAfterYears % 30;
  const hours = totalHours % 24;
  const minutes = totalMinutes % 60;

  const parts = [];
  if (years > 0) parts.push(`${years} ${years === 1 ? "año" : "años"}`);
  if (months > 0) parts.push(`${months} ${months === 1 ? "mes" : "meses"}`);
  if (days > 0) parts.push(`${days} ${days === 1 ? "día" : "días"}`);
  if (hours > 0 && years === 0) parts.push(`${hours} ${hours === 1 ? "hora" : "horas"}`);
  if (minutes > 0 && years === 0 && months === 0) {
    parts.push(`${minutes} ${minutes === 1 ? "minuto" : "minutos"}`);
  }

  if (parts.length === 0) {
    return "menos de 1 minuto";
  }
  if (parts.length === 1) {
    return parts[0];
  }
  return `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}`;
}

function identityMatchesProfile(a, b) {
  if (!a || !b) return false;
  if (a.key && b.key && a.key === b.key) return true;
  if (a.lid && b.lid && a.lid === b.lid) return true;
  const pA = cleanPhone(a.phone || "");
  const pB = cleanPhone(b.phone || "");
  if (pA && pB) {
    if (pA === pB) return true;
    if (pA.length >= 9 && pB.length >= 9 && (pA.endsWith(pB) || pB.endsWith(pA))) return true;
  }
  return false;
}

function getSellerTag(ticketsSold, salesCount = 0) {
  const count = Math.max(Number(ticketsSold) || 0, Number(salesCount) || 0);
  if (count >= 50) return { level: 4, label: "Mejores Vendedores", badge: "👑 Mejores Vendedores", emoji: "👑", min: 50 };
  if (count >= 15) return { level: 3, label: "Top Vendedor", badge: "🔥 Top Vendedor", emoji: "🔥", min: 15 };
  if (count >= 5) return { level: 2, label: "Vendedor Fiable", badge: "✅ Vendedor Fiable", emoji: "✅", min: 5 };
  if (count >= 1) return { level: 1, label: "Vendedor", badge: "🎟️ Vendedor", emoji: "🎟️", min: 1 };
  return null;
}

function recordCompletedTrade(store, escrow) {
  if (!store || !escrow || escrow.statsRecorded) return false;
  const qty = Math.max(1, Number(escrow.quantity) || 1);
  const now = escrow.completedAt || Date.now();

  if (escrow.buyer && (escrow.buyer.key || escrow.buyer.phone || escrow.buyer.lid)) {
    const buyerId = {
      key: escrow.buyer.key || escrow.buyer.phone || escrow.buyer.lid,
      phone: cleanPhone(escrow.buyer.phone || ""),
      lid: escrow.buyer.lid || "",
      name: escrow.buyer.name || ""
    };
    const buyerProfile = updateUserProfile(store, buyerId, {});
    if (buyerProfile) {
      buyerProfile.purchasesCount = (Number(buyerProfile.purchasesCount) || 0) + 1;
      buyerProfile.ticketsBought = (Number(buyerProfile.ticketsBought) || 0) + qty;
      buyerProfile.lastPurchaseAt = now;
    }
  }

  if (escrow.seller && (escrow.seller.key || escrow.seller.phone || escrow.seller.lid)) {
    const sellerId = {
      key: escrow.seller.key || escrow.seller.phone || escrow.seller.lid,
      phone: cleanPhone(escrow.seller.phone || ""),
      lid: escrow.seller.lid || "",
      name: escrow.seller.name || ""
    };
    const prevStats = getUserTradeStats(store, sellerId);
    const prevTag = getSellerTag(prevStats.ticketsSold, prevStats.sales);

    const sellerProfile = updateUserProfile(store, sellerId, {});
    if (sellerProfile) {
      sellerProfile.salesCount = (Number(sellerProfile.salesCount) || 0) + 1;
      sellerProfile.ticketsSold = (Number(sellerProfile.ticketsSold) || 0) + qty;
      sellerProfile.lastSaleAt = now;

      const newStats = getUserTradeStats(store, sellerId);
      const newTag = getSellerTag(newStats.ticketsSold, newStats.sales);
      sellerProfile.sellerTag = newTag ? newTag.label : "";

      if (newTag && (!prevTag || newTag.level > prevTag.level)) {
        escrow._sellerTagUpgraded = {
          prevTag,
          newTag,
          ticketsSold: Math.max(newStats.ticketsSold, newStats.sales)
        };
      }
    }
  }

  escrow.statsRecorded = true;
  return true;
}

function syncHistoricalTradeStats(store) {
  if (!store || !store.escrows || typeof store.escrows !== "object") return 0;
  let updated = 0;
  for (const escrow of Object.values(store.escrows)) {
    if (!escrow || escrow.status !== "COMPLETED" || escrow.statsRecorded) continue;
    if (recordCompletedTrade(store, escrow)) {
      updated++;
    }
  }
  return updated;
}

function recordUserRating(store, sellerIdentity, isPositive) {
  if (!store || !sellerIdentity) return null;
  const sellerId = {
    key: sellerIdentity.key || sellerIdentity.phone || sellerIdentity.lid,
    phone: cleanPhone(sellerIdentity.phone || ""),
    lid: sellerIdentity.lid || "",
    name: sellerIdentity.name || ""
  };
  if (!sellerId.key) return null;
  const profile = updateUserProfile(store, sellerId, {});
  if (!profile) return null;
  if (isPositive) {
    profile.ratingsPositive = (Number(profile.ratingsPositive) || 0) + 1;
  } else {
    profile.ratingsNegative = (Number(profile.ratingsNegative) || 0) + 1;
  }
  return profile;
}

function getUserTradeStats(store, userIdentity) {
  const result = {
    purchases: 0,
    sales: 0,
    ticketsBought: 0,
    ticketsSold: 0,
    ratingsPositive: 0,
    ratingsNegative: 0,
    ratingPct: null
  };
  if (!store || !userIdentity) return result;

  const profiles = ensureUserProfiles(store);
  for (const profile of Object.values(profiles)) {
    if (!profile) continue;
    if (identityMatchesProfile(userIdentity, profile)) {
      result.purchases += Number(profile.purchasesCount) || 0;
      result.sales += Number(profile.salesCount) || 0;
      result.ticketsBought += Number(profile.ticketsBought) || 0;
      result.ticketsSold += Number(profile.ticketsSold) || 0;
      result.ratingsPositive += Number(profile.ratingsPositive) || 0;
      result.ratingsNegative += Number(profile.ratingsNegative) || 0;
    }
  }
  const totalRatings = result.ratingsPositive + result.ratingsNegative;
  if (totalRatings > 0) {
    result.ratingPct = Math.round((result.ratingsPositive / totalRatings) * 100);
  }
  return result;
}

function formatDate(timestamp) {
  const date = new Date(timestamp);
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = date.getFullYear();
  return `${day}/${month}/${year}`;
}

module.exports = {
  DATA_FILE,
  loadStore,
  saveStore,
  flushStore,
  ensureGroup,
  ensureGroupConfig,
  getGroupBrandName,
  phonesMatch,
  getGroupAdminPhones,
  isPhoneGroupAdmin,
  getGroupsManagedByPhone,
  recordSaleLog,
  getSalesLog,
  cleanPhone,
  resolveStoredKey,
  normalizeMemberDefaults,
  upsertMember,
  markMemberLeft,
  recordMessageActivity,
  addReport,
  clearReports,
  recordFakeTicketAttempt,
  addToBlacklist,
  isBlacklisted,
  findPossibleAltOfBlacklisted,
  findDuplicateTicket,
  registerUsedTicket,
  unlockMemberGreeting,
  unlockAllPendingGreetings,
  updateUserProfile,
  findUserProfile,
  recordCompletedTrade,
  syncHistoricalTradeStats,
  recordUserRating,
  getUserTradeStats,
  getSellerTag,
  setMemberVerified,
  recordInvite,
  getInviteCount,
  formatDuration,
  formatDate
};
