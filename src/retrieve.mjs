import { cite, sources, sourceById } from './sources.mjs';

const stop = new Set(('a an and are as at be by can could did do does each for from had has have how i if in is it its may me my of on or our per shall should so than that the their them then there these this those to under upon use was were what when where which who will with would you your explain tell per please exactly usually normally policy hec pakistan').split(' '));
const corpusNames = /\b(?:ugep|gep)\b/g;
const generic = new Set(['degree', 'student', 'program', 'university', 'undergraduate', 'graduate', 'phd', 'bachelor', 'ms', 'mphil', 'requirement']);
const canonical = new Map(Object.entries({
  doctoral: 'phd', phd: 'phd', bs: 'bachelor', bachelor: 'bachelor',
  gpa: 'cgpa', cutoff: 'minimum', shortest: 'minimum', longest: 'maximum',
  completed: 'completion', complete: 'completion', completing: 'completion', timeline: 'duration',
  assistantship: 'assistant', assistantships: 'assistant', taught: 'teach', teaching: 'teach',
  retake: 'repeat', second: 'repeat', failing: 'fail', examiner: 'evaluation',
}));
const expansion = [
  ['coursework', 'course', 'taught'],
  ['dissertation', 'thesis'],
  ['test', 'exam', 'examination', 'assessment'],
  ['admission', 'entry', 'admit', 'eligibility', 'application'],
  ['funding', 'stipend', 'scholarship'],
  ['supervisor', 'supervision', 'supervise'],
  ['timeline', 'duration', 'length', 'year', 'semester'],
  ['award', 'completion', 'graduation', 'graduate'],
  ['minimum', 'atleast', 'least', 'min'],
  ['maximum', 'most', 'max', 'limit'],
  ['field', 'internship', 'placement'],
  ['transfer', 'switch', 'move', 'transferring'],
  ['minor', 'minors'],
  ['research', 'study', 'investigation'],
  ['recognition', 'recognised', 'recognized'],
  ['noc', 'clearance', 'objection'],
  ['appeal', 'grievance', 'complaint'],
  ['evaluation', 'evaluate', 'examiner', 'reviewer', 'assessor'],
  ['launch', 'open', 'opening', 'start'],
  ['withdrawal', 'exit', 'leave'],
];

function normalized(text) {
  return text.toLowerCase().normalize('NFKC').replace(/m[.\s-]+phil\b/g, 'mphil')
    .replace(/ph[.\s-]+d\b/g, 'phd').replace(/c\s*g\s*p\s*a\b/g, 'cgpa')
    .replace(/credit\s+hours?/g, 'credit hour').replace(/course[ -]+work/g, 'coursework')
    .replace(/at\s+least/g, 'atleast').replace(/\bprogrammes\b/g, 'programs')
    .replace(/\bprogramme\b/g, 'program').replace(/\bn\.?\s*o\.\s*c\.?\b/g, 'noc');
}

function stem(word) {
  if (word.length >= 5 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (word.length >= 5 && word.endsWith('s') && !word.endsWith('ss') && word !== 'thesis') return word.slice(0, -1);
  return word;
}

function words(text) {
  return (normalized(text).match(/\p{L}[\p{L}\d-]*|\d+(?:\.\d+)?/gu) ?? [])
    .filter((word) => word.length > 1 && !stop.has(word)).map(stem);
}

const alternatives = new Map(expansion.flatMap((cluster) => {
  const terms = [...new Set(cluster.map(stem))];
  return terms.map((term) => [term, terms.filter((item) => item !== term)]);
}));

function countTerms(terms) {
  const values = new Map();
  for (const term of terms) values.set(term, (values.get(term) ?? 0) + 1);
  return values;
}

function scopeHint(question) {
  const lower = normalized(question);
  const undergraduate = /\b(?:ugep|undergraduate|bs|bachelor|associate degree|capstone)\b/i.test(lower);
  const graduate = /\b(?:gep|ms|mphil|phd|postgraduate|graduate (?:program|level|admission))\b/i.test(lower);
  if (undergraduate === graduate) return 'all';
  return undergraduate ? 'ugep' : 'gep';
}

const currentQuery = /\b(?:latest|currently|current update|current (?:hec )?classification|most recent|as of (?:today|20\d{2})|post[- ]2023|202[4-9] update|202[4-9] circular|now compulsory)\b/i;
const outsideQuery = /\b(?:student visa|immigration|open jobs|job vacancies|phone number|whatsapp number|application (?:fee|deadline)|campus (?:address|hostel)|hostel rate|fee refund|refund fees|tuition|degree attestation|equivalence certificate|exchange rate|admission date|recognis(?:e|ed) campus|recogniz(?:e|ed) campus|university ranking|scholarship (?:deadline|application)|ranking (?:of|this year))\b/i;

function scopeMessage(reason) {
  return {
    date: 'This index covers two 2023 policy editions. Check HEC for later amendments or current requirements.',
    excluded: 'That topic is outside the two education policies in this index.',
    language: 'Search is in English. Try a short English question or an acronym from the policy.',
    weak: 'The index did not find enough matching evidence. Try adding a program level or a policy term.',
  }[reason];
}

function displayText(text) {
  // Show an extract up to the boundary of a complete word.
  if (text.length <= 470) return text;
  const end = text.lastIndexOf(' ', 470);
  return text.slice(0, end > 0 ? end : 470);
}

export function createRetriever(index) {
  if (index?.schema !== 1 || !Array.isArray(index.passages) || !index.passages.length ||
      sources.some((source) => index.sources?.[source.id] !== source.sha256)) {
    throw new Error('The index is missing or uses a different policy revision. Run the index command.');
  }
  const documents = index.passages.map((passage) => {
    const source = sourceById.get(passage.source);
    if (!source || !Number.isInteger(passage.page) || passage.page < source.firstIndexedPage ||
        passage.page > source.lastIndexedPage || typeof passage.text !== 'string' || typeof passage.title !== 'string') {
      throw new Error('Malformed indexed passage. Rebuild the index.');
    }
    const terms = words(passage.text);
    const headings = words(passage.title);
    return {
      passage, length: terms.length || 1, terms: countTerms(terms), normalizedTerms: countTerms(terms.map((term) => canonical.get(term) ?? term)),
      title: new Set(headings.map((term) => canonical.get(term) ?? term)),
    };
  });
  const frequencies = countTerms(documents.flatMap(({ terms }) => [...terms.keys()]));
  const canonicalFrequencies = countTerms(documents.flatMap(({ normalizedTerms }) => [...normalizedTerms.keys()]));
  const average = documents.reduce((sum, document) => sum + document.length, 0) / documents.length;
  const rarity = (word, frequencyTable) => {
    const found = frequencyTable.get(word) ?? 0;
    return Math.log(1 + (documents.length - found + 0.5) / (found + 0.5));
  };

  return function retrieve(question, { scope = 'all', limit = 4, mode = 'expanded' } = {}) {
    if (typeof question !== 'string' || !question.trim() || question.length > 600)
      throw new Error('Ask a question between 1 and 600 characters.');
    if (scope !== 'all' && !sourceById.has(scope)) throw new Error('Choose all, ugep, or gep.');
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new Error('Choose between 1 and 10 passages.');
    if (mode !== 'expanded' && mode !== 'lexical') throw new Error('Choose expanded or lexical retrieval.');
    const abstain = (reason) => ({ status: 'abstained', reason, message: scopeMessage(reason), evidence: [] });
    if (currentQuery.test(question)) return abstain('date');
    if (outsideQuery.test(question)) return abstain('excluded');
    if (/[\u0600-\u06ff]/u.test(question) && !/[a-z]{3}/i.test(question)) return abstain('language');
    const hinted = mode === 'expanded' && scope === 'all' ? scopeHint(question) : scope;
    const rawTerms = words(normalized(question).replace(corpusNames, ' '));
    const expanded = mode === 'expanded';
    const queryTerms = [...new Set(expanded ? rawTerms.map((term) => canonical.get(term) ?? term) : rawTerms)];
    if (!queryTerms.length) return abstain('weak');
    const specifics = expanded ? queryTerms.filter((term) => !generic.has(term)) : queryTerms;
    const focusTerms = specifics.length ? specifics : queryTerms;
    const requiredCount = Math.min(focusTerms.length, focusTerms.length > 3 ? 2 : 1);
    const scored = [];
    for (const document of documents) {
      if (hinted !== 'all' && document.passage.source !== hinted) continue;
      let score = 0;
      let matched = 0;
      let exact = 0;
      let focusedMatches = 0;
      const lengthNorm = 0.25 + 0.75 * document.length / average;
      for (const term of queryTerms) {
        const weight = Math.min(5, rarity(term, expanded ? canonicalFrequencies : frequencies)) * (expanded && generic.has(term) ? 0.45 : 1);
        const termCounts = expanded ? document.normalizedTerms : document.terms;
        const exactCount = termCounts.get(term) ?? 0;
        const related = expanded ? (alternatives.get(term) ?? []) : [];
        const relatedCount = Math.max(0, ...related.map((candidate) => termCounts.get(canonical.get(candidate) ?? candidate) ?? 0));
        if (!exactCount && !relatedCount) continue;
        matched++;
        if (focusTerms.includes(term)) {
          focusedMatches++;
          if (exactCount) exact++;
        }
        const count = exactCount || relatedCount;
        score += weight * count * 2.2 / (count + 1.2 * lengthNorm) * (exactCount ? 1 : 0.18);
        if (expanded && document.title.has(term)) score += 0.51 * weight;
      }
      if (focusedMatches < requiredCount || !exact) continue;
      if (queryTerms.length > 1 && (focusedMatches / focusTerms.length < (expanded ? 0.27 : 0.34) || score < 1.05)) continue;
      scored.push({ ...document.passage, score: score * (0.7 + 0.3 * matched / queryTerms.length) });
    }
    scored.sort((left, right) => right.score - left.score || left.page - right.page || left.id.localeCompare(right.id));
    if (!scored.length) return abstain('weak');
    const bestPerPage = [];
    const pages = new Set();
    for (const entry of scored) {
      if (entry.score < scored[0].score * 0.31) break;
      const key = entry.source + '/' + entry.page;
      if (pages.has(key)) continue;
      pages.add(key);
      bestPerPage.push(entry);
      if (bestPerPage.length === limit) break;
    }
    return {
      status: 'evidence',
      scope: hinted,
      evidence: bestPerPage.map((entry, index) => ({
        id: 'S' + (index + 1), passage: entry.id, heading: entry.title, excerpt: displayText(entry.text),
        truncated: entry.text.length > 470,
        ...cite(entry),
      })),
    };
  };
}
