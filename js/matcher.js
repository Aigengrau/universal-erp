/**
 * Matching supplier document lines to catalogue products.
 *
 * This is the piece that does the actual work in a document-automation
 * project, and the design principle is one sentence:
 *
 *   IT IS BETTER TO FLAG A LINE THAN TO GUESS IT.
 *
 * An automation that is 95% right and silent about the other 5% is worse than
 * no automation, because the 5% is now invisible and posted to the books.
 * So every line gets a confidence score and falls into one of three tiers,
 * and only the top tier is applied without a human looking.
 *
 * The ladder, strongest signal first:
 *
 *   1. EAN / barcode in the line            → 1.00, decisive
 *   2. SKU appearing anywhere in the text    → 0.98
 *   3. Exact match on the normalised name    → 0.95
 *   4. Token overlap + edit distance         → 0.0–0.92, and the gap to the
 *                                              runner-up decides ambiguity
 *
 * Step 4 is the only one that can be wrong, which is why its score is capped
 * below the thresholds that auto-apply on their own.
 */

export const TIERS = {
  /** Apply without asking — but only together with MIN_LEAD below. */
  MATCHED: 0.8,
  /** Plausible, but a human confirms. Below this it is not offered at all. */
  AMBIGUOUS: 0.55,
};

/**
 * A fuzzy match only auto-applies if it also beats the runner-up by this much.
 *
 * For fuzzy matching the RELATIVE score is the real safety mechanism, not the
 * absolute one. "Shelf oak" scoring 0.77 against both the 80cm and the 120cm
 * shelf is a coin toss however high the number looks; "Oak shelf 80cm" scoring
 * 0.89 against a runner-up of 0.63 is a match. So the threshold is permissive
 * and the lead requirement does the work.
 */
const MIN_LEAD = 0.1;

/** Ceiling on any fuzzy score, so no amount of textual similarity can reach
 *  the certainty of a barcode or an SKU. */
const FUZZY_CAP = 0.94;

/* ── Normalisation ──────────────────────────────────────────────────────── */

/**
 * Lower-cases, strips punctuation, and folds the vocabulary that suppliers
 * write differently from us. The synonym list is where domain knowledge lives
 * in a matcher like this — it grows one line at a time as real documents
 * arrive, and it is the single highest-leverage thing to maintain.
 */
const SYNONYMS = {
  blk: 'black', wht: 'white', pc: 'pack', pcs: 'pack', pk: 'pack',
  strp: 'strip', mtr: 'm', metre: 'm', meter: 'm', mm: 'mm',
  set: 'pack', x4: 'pack 4', '4x': 'pack 4',
};

const STOPWORDS = new Set(['the', 'of', 'and', 'with', 'per', 'a', 'for']);

export function normalise(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function tokenise(text) {
  return normalise(text)
    // Split digit/letter boundaries BEFORE folding synonyms, so "100pc"
    // becomes "100 pc" and the synonym table can reach the "pc". Without this
    // every quantity-with-unit is one opaque token that matches nothing.
    .replace(/(\d)(\p{L})/gu, '$1 $2')
    .replace(/(\p{L})(\d)/gu, '$1 $2')
    .split(' ')
    .filter((t) => t && !STOPWORDS.has(t))
    .map((t) => SYNONYMS[t] ?? t)
    .flatMap((t) => t.split(' '))
    .filter(Boolean);
}

/**
 * Splits tokens into words and numbers.
 *
 * Numbers are compared separately because they carry far more discriminating
 * power than words do, and conflating the two is what makes a naive matcher
 * confuse an 80cm shelf with a 120cm one: both share every word, and the only
 * thing that distinguishes them is a number that a bag-of-words score dilutes
 * into insignificance.
 *
 * Bare notation left behind by the split is dropped. A unit ("cm", "mm") is
 * notation, not information, and keeping it penalises a document that wrote
 * "80" where the catalogue wrote "80cm". So is a lone "x": splitting "x4" into
 * "x 4" leaves a multiplier symbol that matches nothing and dilutes every real
 * word it sits beside.
 */
const NOTATION = new Set(['cm', 'mm', 'm', 'kg', 'g', 'l', 'ml', 'pc', 'in', 'ft', 'x']);

export function split(text) {
  const words = [];
  const nums = [];
  for (const token of tokenise(text)) {
    if (/^\d+(?:\.\d+)?$/.test(token)) nums.push(Number(token));
    else if (!NOTATION.has(token)) words.push(token);
  }
  return { words, nums };
}

/* ── Similarity ─────────────────────────────────────────────────────────── */

/** Levenshtein, iterative with two rows — enough for product names. */
export function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array(b.length + 1);

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length];
}

const editSimilarity = (a, b) => {
  const longest = Math.max(a.length, b.length);
  return longest === 0 ? 1 : 1 - editDistance(a, b) / longest;
};

/**
 * Token-overlap similarity, weighted towards covering the CATALOGUE name.
 *
 * Asymmetry matters here. "Shelf oak" against "Oak shelf 80cm" covers every
 * token it contains, but only two thirds of the product's — and that missing
 * third ("80cm") is exactly what distinguishes it from the 120cm shelf. A
 * symmetric Jaccard score would rate both shelves identically and the line
 * would be auto-applied to whichever sorted first.
 */
function tokenSimilarity(docTokens, productTokens) {
  if (!docTokens.length || !productTokens.length) return 0;
  const docSet = new Set(docTokens);
  const prodSet = new Set(productTokens);

  let shared = 0;
  for (const t of prodSet) if (docSet.has(t)) shared++;

  const productCoverage = shared / prodSet.size;
  const docCoverage = shared / docSet.size;
  return 0.65 * productCoverage + 0.35 * docCoverage;
}

/**
 * Agreement between the numbers in the two strings.
 *
 * Neutral (1) when neither side has a number — most products have none and
 * should not be penalised for it. Weak (0.5) when only one side does: that
 * neither confirms nor denies. Decisive when both do, which is the case that
 * separates the 80cm shelf from the 120cm one.
 */
function numberSimilarity(docNums, prodNums) {
  if (!docNums.length && !prodNums.length) return 1;
  if (!docNums.length || !prodNums.length) return 0.5;
  const prodSet = new Set(prodNums);
  const shared = docNums.filter((n) => prodSet.has(n)).length;
  return shared / Math.max(docNums.length, prodNums.length);
}

/* ── Scoring ────────────────────────────────────────────────────────────── */

function scoreProduct(line, product) {
  const code = normalise(line.raw_code);
  const text = normalise(line.raw_name);

  // 1. Barcode — decisive. A supplier that prints an EAN has told us exactly
  //    what it is, and no amount of name mangling should override that.
  if (code && product.ean && code === normalise(product.ean)) {
    return { score: 1, reason: 'EAN match' };
  }

  // 2. SKU, from the code column or embedded in the description.
  const sku = normalise(product.sku);
  if (sku && (code === sku || text.includes(sku))) {
    return { score: 0.98, reason: 'SKU match' };
  }

  // 3. The whole normalised name, identical.
  if (text && text === normalise(product.name)) {
    return { score: 0.95, reason: 'exact name' };
  }

  // 4. Fuzzy, from three independent signals.
  //
  //    words  — which terms they share, asymmetric towards covering the
  //             catalogue name, because the tokens the product has and the
  //             document lacks are usually the distinguishing ones.
  //    nums   — the strongest discriminator when present. Carried separately
  //             rather than mixed into the words, or a single digit's worth of
  //             difference gets diluted into insignificance.
  //    chars  — catches typos that token matching misses ("strp"), but weighted
  //             low because it punishes word reordering, which is precisely
  //             what token matching is for.
  const doc = split(line.raw_name);
  const prod = split(product.name);

  const words = tokenSimilarity(doc.words, prod.words);
  const nums = numberSimilarity(doc.nums, prod.nums);
  const chars = editSimilarity(normalise(line.raw_name), normalise(product.name));

  // Rounded here, once, so that the score COMPARED against the tier threshold
  // is the same score REPORTED to the user. Comparing an unrounded 0.7999…
  // against a 0.8 threshold while displaying "0.80" produces a line that is
  // held for review and gives a confidence that says it should not have been —
  // an inconsistency nobody can debug from the screen.
  const score = Math.min(FUZZY_CAP, round2(0.55 * words + 0.25 * nums + 0.2 * chars));

  return {
    score,
    reason: `fuzzy — ${(words * 100) | 0}% words, ${(nums * 100) | 0}% numbers, ${(chars * 100) | 0}% characters`,
  };
}

/**
 * Matches one line against the catalogue.
 *
 * Returns the chosen product (or null), a confidence, a human-readable reason,
 * and the runners-up — which the review queue shows as one-click alternatives,
 * so resolving an ambiguous line is a click rather than a search.
 */
export function matchLine(line, products) {
  const scored = products
    .map((product) => ({ product, ...scoreProduct(line, product) }))
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  const runnerUp = scored[1];

  if (!best || best.score < TIERS.AMBIGUOUS) {
    return {
      product_id: null,
      confidence: best ? round2(best.score) : 0,
      status: 'unmatched',
      reason: 'nothing in the catalogue is close enough',
      candidates: scored.slice(0, 3).map(toCandidate),
    };
  }

  const lead = best.score - (runnerUp?.score ?? 0);
  const decisive = best.score >= 0.95; // a code match needs no lead

  if (best.score >= TIERS.MATCHED && (decisive || lead >= MIN_LEAD)) {
    return {
      product_id: best.product.id,
      confidence: round2(best.score),
      status: 'matched',
      reason: best.reason,
      candidates: scored.slice(0, 3).map(toCandidate),
    };
  }

  // Close, but either not confident enough or too close to the runner-up.
  // Refusing to choose here is the feature, not a shortcoming.
  return {
    product_id: null,
    confidence: round2(best.score),
    status: 'ambiguous',
    reason: lead < MIN_LEAD && runnerUp
      ? `too close to call: ${best.product.sku} ${pct(best.score)} vs ${runnerUp.product.sku} ${pct(runnerUp.score)}`
      : `best guess only ${pct(best.score)}`,
    candidates: scored.slice(0, 3).map(toCandidate),
  };
}

export function matchDocument(doc, products) {
  return {
    ...doc,
    lines: doc.lines.map((line) => {
      // A line a human already resolved is never re-matched — rerunning the
      // matcher must not undo someone's decision.
      if (line.status === 'resolved') return line;
      return { ...line, ...matchLine(line, products) };
    }),
  };
}

export function summarise(doc) {
  const counts = { matched: 0, ambiguous: 0, unmatched: 0, resolved: 0, excluded: 0, pending: 0 };
  for (const l of doc.lines) counts[l.status] = (counts[l.status] ?? 0) + 1;

  const needsReview = counts.ambiguous + counts.unmatched + counts.pending;
  // An excluded line is a decided line — a service charge or a fee that is
  // legitimately not a catalogue product. It does not block posting, but it
  // also is not postable, so a document of nothing BUT exclusions has nothing
  // to post and must not offer the button.
  const postable = counts.matched + counts.resolved;

  return {
    ...counts,
    total: doc.lines.length,
    needsReview,
    postable,
    ready: needsReview === 0 && postable > 0,
    /** Share of lines the machine decided on its own — the number to quote
     *  when someone asks what the automation actually bought them. */
    autoRate: doc.lines.length ? Math.round((counts.matched / doc.lines.length) * 100) : 0,
  };
}

const toCandidate = ({ product, score, reason }) => ({
  product_id: product.id, sku: product.sku, name: product.name,
  score: round2(score), reason,
});

const round2 = (n) => Math.round(n * 100) / 100;
const pct = (n) => `${Math.round(n * 100)}%`;
