import { Prisma } from '@prisma/client';

/**
 * Single named threshold for pg_trgm word_similarity on participant names.
 * Tuned for short/medium Indian names (e.g. "karn" <-> "karan", "sooraj" <-> "suraj").
 */
export const SEARCH_SIMILARITY_THRESHOLD = 0.35;

const ACCENT_FROM = 'àáâãäåāăąèéêëēĕėęěìíîïĩīĭįòóôõöøōŏőùúûüũūŭůűýÿžźżçćčñńňśšşđďł';
const ACCENT_TO   = 'aaaaaaaaaeeeeeeeeeiiiiiiiiooooooooouuuuuuuuuyyzzzcccnnnsssddl';

/**
 * Normalizes text for search: strips accents, lowercases, replaces punctuation
 * with spaces, trims, and collapses repeated whitespace.
 */
export function normalizeSearchText(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Normalizes phone input to digits only, ignoring Indian country code (+91/91)
 * or a leading 0 on 11-digit numbers.
 */
export function normalizePhoneDigits(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

export function splitSearchWords(value) {
  const normalized = normalizeSearchText(value);
  return normalized ? normalized.split(' ') : [];
}

/**
 * Classifies a raw query string according to the admin search specification.
 */
export function classifySearchQuery(rawQuery) {
  const raw = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  const normalized = normalizeSearchText(raw);
  const words = normalized ? normalized.split(' ') : [];
  const rawCompact = raw.toLowerCase().trim();
  const digitsOnly = /^[\d\s+\-()]+$/.test(raw) ? normalizePhoneDigits(raw) : '';
  const isShort = normalized.length === 1;
  const isMultiWord = words.length > 1;
  const isPhoneLike = digitsOnly.length >= 2;
  const allowPhoneStart = digitsOnly.length >= 2;
  const allowPhoneLast4 = digitsOnly.length >= 4;
  const allowIdMatch = rawCompact.length >= 3;
  const allowContains = normalized.length >= 2 && !isMultiWord;
  const allowFuzzy = normalized.length >= 3 && !isMultiWord && digitsOnly.length === 0;
  const exactTrunk = /^#?\d{1,6}$/.test(raw) ? Number(raw.replace(/\D/g, '')) : null;

  return {
    raw,
    rawCompact,
    normalized,
    words,
    digitsOnly,
    isShort,
    isMultiWord,
    isPhoneLike,
    allowPhoneStart,
    allowPhoneLast4,
    allowIdMatch,
    allowContains,
    allowFuzzy,
    exactTrunk,
  };
}

/**
 * SQL expression for normalized participant name (matches normalizeSearchText).
 */
function sqlNormalizedNameExpr() {
  return Prisma.sql`trim(regexp_replace(regexp_replace(lower(translate(r.participant_name, ${ACCENT_FROM}, ${ACCENT_TO})), '[^a-z0-9]+', ' ', 'g'), '\\s+', ' ', 'g'))`;
}

/**
 * SQL expression for normalized mobile number digits (strips +91 / leading 0).
 */
function sqlNormalizedPhoneExpr() {
  return Prisma.sql`(CASE
    WHEN length(regexp_replace(r.mobile_number, '\\D', '', 'g')) = 12 AND left(regexp_replace(r.mobile_number, '\\D', '', 'g'), 2) = '91'
      THEN right(regexp_replace(r.mobile_number, '\\D', '', 'g'), 10)
    WHEN length(regexp_replace(r.mobile_number, '\\D', '', 'g')) = 11 AND left(regexp_replace(r.mobile_number, '\\D', '', 'g'), 1) = '0'
      THEN right(regexp_replace(r.mobile_number, '\\D', '', 'g'), 10)
    ELSE regexp_replace(r.mobile_number, '\\D', '', 'g')
  END)`;
}

/**
 * SQL expression matching the exact CONFIRMED_PAID_WHERE predicate from
 * paymentSettlement.service.js so unpaid/unverified participants never appear.
 */
function sqlConfirmedPaidClause() {
  return Prisma.sql`(
    r.registration_status = 'CONFIRMED'
    AND r.payment_status = 'PAID'
    AND p.status = 'PAID'
    AND (
      (p.cashfree_confirmed_at IS NOT NULL AND p.cashfree_order_id IS NOT NULL AND p.cashfree_payment_id IS NOT NULL)
      OR (p.cashfree_order_id IS NULL AND (p.manual_confirmation->>'confirmedAt') LIKE '%T%')
      OR (p.cashfree_order_id IS NULL AND p.verification_source IN ('ADMIN_OFFLINE', 'ADMIN_MANUAL'))
      OR (p.cashfree_order_id IS NULL AND p.verification_source LIKE 'ADMIN_OFFLINE (%')
      OR (p.cashfree_order_id IS NULL AND p.verification_source LIKE 'ADMIN_MANUAL (%')
      OR (p.cashfree_order_id IS NULL AND p.verification_source LIKE 'ADMIN_ONSITE:%')
    )
  )`;
}

/**
 * Shared parameterized PostgreSQL search + ranking + pagination helper for all
 * admin participant search bars.
 *
 * Uses Prisma.sql tagged templates exclusively (no $queryRawUnsafe, no string SQL).
 * All scoping filters (CONFIRMED_PAID_WHERE, competition, category, group,
 * source, uncompleted-only) are applied inside the CTE BEFORE ranking, counting,
 * and pagination.
 */
export async function queryRankedParticipantSearch(prisma, {
  rawQuery,
  requireConfirmedPaid = true,
  includeUncompletedOnly = false,
  competitionId = '',
  categoryId = '',
  groupId = '',
  source = '',
  unassignedOnly = false,
  includeTrunkMatch = false,
  page = 1,
  limit = 15,
  offset = null,
}) {
  const q = classifySearchQuery(rawQuery);
  if (!q.normalized && !q.rawCompact) {
    return { ids: [], total: 0, metaById: new Map(), fuzzyOnly: false };
  }

  const effectiveLimit = Math.max(1, Math.min(100, Number(limit) || 15));
  const effectiveOffset =
    offset !== null ? Math.max(0, Number(offset) || 0) : Math.max(0, (Math.max(1, Number(page) || 1) - 1) * effectiveLimit);

  const scopeConditions = [];
  if (requireConfirmedPaid) {
    scopeConditions.push(sqlConfirmedPaidClause());
  }
  if (includeUncompletedOnly) {
    scopeConditions.push(Prisma.sql`c.is_completed = false`);
  }
  if (competitionId) {
    scopeConditions.push(Prisma.sql`r.competition_id = ${competitionId}`);
  }
  if (categoryId) {
    scopeConditions.push(Prisma.sql`r.category_id = ${categoryId}`);
  }
  if (groupId) {
    scopeConditions.push(Prisma.sql`r.group_id = ${groupId}`);
  }
  if (source === 'ONLINE') {
    scopeConditions.push(Prisma.sql`r.is_manual = false`);
  } else if (source === 'MANUAL') {
    scopeConditions.push(Prisma.sql`r.is_manual = true`);
  }
  if (unassignedOnly) {
    scopeConditions.push(Prisma.sql`r.trunk_number IS NULL`);
  }

  const whereScope = scopeConditions.length
    ? Prisma.join(scopeConditions, ' AND ')
    : Prisma.sql`TRUE`;

  const normName = sqlNormalizedNameExpr();
  const normPhone = sqlNormalizedPhoneExpr();
  const rawCode = Prisma.sql`lower(coalesce(r.registration_code, ''))`;
  const rawOrder = Prisma.sql`lower(coalesce(p.cashfree_order_id, ''))`;
  const rawTxn = Prisma.sql`lower(coalesce(p.cashfree_payment_id, ''))`;

  // Exact match predicates (Rank 1)
  const exactPredicates = [
    Prisma.sql`norm_name = ${q.normalized}`,
  ];
  if (q.allowIdMatch) {
    exactPredicates.push(Prisma.sql`raw_code = ${q.rawCompact}`);
    exactPredicates.push(Prisma.sql`raw_order = ${q.rawCompact}`);
    exactPredicates.push(Prisma.sql`raw_txn = ${q.rawCompact}`);
  }
  if (q.allowPhoneStart) {
    exactPredicates.push(Prisma.sql`norm_phone = ${q.digitsOnly}`);
  }
  if (includeTrunkMatch && q.exactTrunk !== null) {
    exactPredicates.push(Prisma.sql`r_trunk = ${q.exactTrunk}`);
  }
  const exactMatchSql = Prisma.join(exactPredicates, ' OR ');

  // First-word / multi-word prefix predicates (Rank 2)
  const firstWordPrefixSql = q.isMultiWord
    ? Prisma.sql`(
        name_words[1] LIKE ${q.words[0] + '%'}
        AND (
          SELECT bool_and(EXISTS (SELECT 1 FROM unnest(name_words) AS w WHERE w LIKE word_item || '%'))
          FROM unnest(${q.words}::text[]) AS word_item
        )
      )`
    : Prisma.sql`name_words[1] LIKE ${q.normalized + '%'}`;

  // Any other word starts with query (or multi-word where every query word matches some word start) (Rank 3)
  const otherWordPrefixSql = q.isMultiWord
    ? Prisma.sql`(
        SELECT bool_and(EXISTS (SELECT 1 FROM unnest(name_words) AS w WHERE w LIKE word_item || '%'))
        FROM unnest(${q.words}::text[]) AS word_item
      )`
    : Prisma.sql`EXISTS (SELECT 1 FROM unnest(name_words) AS w WHERE w LIKE ${q.normalized + '%'})`;

  // Code, phone, order ID, or transaction ID starts with (or phone last 4+ digits) (Rank 4)
  const idPrefixPredicates = [];
  if (q.allowPhoneStart) {
    idPrefixPredicates.push(Prisma.sql`norm_phone LIKE ${q.digitsOnly + '%'}`);
  }
  if (q.allowPhoneLast4) {
    idPrefixPredicates.push(
      Prisma.sql`(length(${q.digitsOnly}) >= 4 AND right(norm_phone, length(${q.digitsOnly})) = ${q.digitsOnly})`
    );
  }
  if (q.allowIdMatch) {
    idPrefixPredicates.push(Prisma.sql`raw_code LIKE ${q.rawCompact + '%'}`);
    idPrefixPredicates.push(Prisma.sql`raw_order LIKE ${q.rawCompact + '%'}`);
    idPrefixPredicates.push(Prisma.sql`raw_txn LIKE ${q.rawCompact + '%'}`);
  }
  const idPrefixSql = idPrefixPredicates.length
    ? Prisma.join(idPrefixPredicates, ' OR ')
    : Prisma.sql`FALSE`;

  // Name / code / ID contains (Rank 5, 3+ chars only, never 1-2 chars)
  const containsPredicates = [];
  if (q.allowContains) {
    containsPredicates.push(Prisma.sql`norm_name LIKE ${'%' + q.normalized + '%'}`);
  }
  if (q.allowIdMatch) {
    containsPredicates.push(Prisma.sql`raw_code LIKE ${'%' + q.rawCompact + '%'}`);
    containsPredicates.push(Prisma.sql`raw_order LIKE ${'%' + q.rawCompact + '%'}`);
    containsPredicates.push(Prisma.sql`raw_txn LIKE ${'%' + q.rawCompact + '%'}`);
  }
  const containsSql = containsPredicates.length
    ? Prisma.join(containsPredicates, ' OR ')
    : Prisma.sql`FALSE`;

  // pg_trgm similarity (Rank 6, 3+ chars, single word, names only)
  const simExpr = Prisma.sql`word_similarity(${q.normalized}, norm_name)`;
  const fuzzySql = q.allowFuzzy
    ? Prisma.sql`word_similarity(${q.normalized}, norm_name) >= ${SEARCH_SIMILARITY_THRESHOLD}`
    : Prisma.sql`FALSE`;

  const rows = await prisma.$queryRaw`
    WITH scoped AS (
      SELECT
        r.id,
        r.participant_name,
        r.trunk_number AS r_trunk,
        COALESCE(p.paid_at, r.created_at) AS sort_date,
        ${normName} AS norm_name,
        string_to_array(${normName}, ' ') AS name_words,
        ${normPhone} AS norm_phone,
        ${rawCode} AS raw_code,
        ${rawOrder} AS raw_order,
        ${rawTxn} AS raw_txn
      FROM registrations r
      LEFT JOIN payments p ON p.registration_id = r.id
      INNER JOIN competitions c ON c.id = r.competition_id
      WHERE ${whereScope}
    ),
    ranked AS (
      SELECT
        id,
        participant_name,
        norm_name,
        sort_date,
        CASE
          WHEN ${exactMatchSql} THEN 1
          WHEN ${firstWordPrefixSql} THEN 2
          WHEN ${otherWordPrefixSql} THEN 3
          WHEN ${idPrefixSql} THEN 4
          WHEN ${containsSql} THEN 5
          WHEN ${fuzzySql} THEN 6
          ELSE 99
        END AS match_rank,
        CASE
          WHEN ${fuzzySql} THEN ${simExpr}
          ELSE 0
        END AS sim_score
      FROM scoped
    ),
    matched AS (
      SELECT
        id,
        participant_name,
        norm_name,
        sort_date,
        match_rank,
        sim_score,
        COUNT(*) OVER() AS total_count,
        BOOL_AND(match_rank = 6) OVER() AS fuzzy_only
      FROM ranked
      WHERE match_rank < 99
    )
    SELECT
      id,
      match_rank,
      sim_score::float8 AS sim_score,
      total_count::int AS total_count,
      fuzzy_only
    FROM matched
    ORDER BY
      match_rank ASC,
      CASE WHEN match_rank = 6 THEN sim_score ELSE 0 END DESC,
      length(norm_name) ASC,
      lower(participant_name) ASC,
      sort_date DESC
    LIMIT ${effectiveLimit}
    OFFSET ${effectiveOffset}
  `;

  if (!rows.length) {
    // When offset is past the end (rare), still fetch accurate total count.
    if (effectiveOffset > 0) {
      const countRows = await prisma.$queryRaw`
        WITH scoped AS (
          SELECT
            r.id,
            r.trunk_number AS r_trunk,
            ${normName} AS norm_name,
            string_to_array(${normName}, ' ') AS name_words,
            ${normPhone} AS norm_phone,
            ${rawCode} AS raw_code,
            ${rawOrder} AS raw_order,
            ${rawTxn} AS raw_txn
          FROM registrations r
          LEFT JOIN payments p ON p.registration_id = r.id
          INNER JOIN competitions c ON c.id = r.competition_id
          WHERE ${whereScope}
        ),
        ranked AS (
          SELECT
            id,
            CASE
              WHEN ${exactMatchSql} THEN 1
              WHEN ${firstWordPrefixSql} THEN 2
              WHEN ${otherWordPrefixSql} THEN 3
              WHEN ${idPrefixSql} THEN 4
              WHEN ${containsSql} THEN 5
              WHEN ${fuzzySql} THEN 6
              ELSE 99
            END AS match_rank
          FROM scoped
        )
        SELECT COUNT(*)::int AS total_count, COALESCE(BOOL_AND(match_rank = 6), false) AS fuzzy_only
        FROM ranked
        WHERE match_rank < 99
      `;
      return {
        ids: [],
        total: countRows[0]?.total_count || 0,
        metaById: new Map(),
        fuzzyOnly: Boolean(countRows[0]?.total_count > 0 && countRows[0]?.fuzzy_only),
      };
    }
    return { ids: [], total: 0, metaById: new Map(), fuzzyOnly: false };
  }

  const rankToType = {
    1: 'EXACT',
    2: 'FIRST_WORD_PREFIX',
    3: 'WORD_PREFIX',
    4: 'ID_PREFIX',
    5: 'CONTAINS',
    6: 'FUZZY',
  };

  const metaById = new Map();
  for (const row of rows) {
    metaById.set(row.id, {
      rank: row.match_rank,
      matchType: rankToType[row.match_rank] || 'CONTAINS',
      similarity: row.sim_score || 0,
      isFuzzy: row.match_rank === 6,
    });
  }

  return {
    ids: rows.map((r) => r.id),
    total: rows[0].total_count,
    metaById,
    fuzzyOnly: Boolean(rows[0].fuzzy_only),
  };
}
