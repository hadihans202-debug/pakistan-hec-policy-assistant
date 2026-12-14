import { sourceById } from './sources.mjs';

function validPageLabel(label) {
  const [id, page, extra] = typeof label === 'string' ? label.split('/') : [];
  const source = sourceById.get(id);
  return source && extra === undefined && /^\d+$/.test(page ?? '') &&
    Number(page) >= source.firstIndexedPage && Number(page) <= source.lastIndexedPage;
}

export function evaluate(retrieve, dataset, mode = 'expanded') {
  if (!Array.isArray(dataset) || !dataset.length) throw new Error('Provide a nonempty labeled dataset.');
  const rows = dataset.map(({ id, question, expectedPages, scope }) => {
    if (typeof id !== 'string' || !id.trim() || !Array.isArray(expectedPages) ||
        !expectedPages.every(validPageLabel)) throw new Error('Invalid evaluation labels in ' + id);
    const result = retrieve(question, { scope: scope ?? 'all', mode, limit: 5 });
    const returned = result.evidence.map(({ source, page }) => source + '/' + page);
    const rank = returned.findIndex((page) => expectedPages.includes(page)) + 1;
    return { id, question, expectedPages, returned, rank, abstained: result.status === 'abstained' };
  });
  if (new Set(rows.map(({ id }) => id)).size !== rows.length) throw new Error('Evaluation IDs must be unique.');
  const answered = rows.filter(({ expectedPages }) => expectedPages.length);
  const outside = rows.filter(({ expectedPages }) => !expectedPages.length);
  const ratio = (count, total) => total ? count / total : null;
  return {
    mode, questions: rows.length, answerableQuestions: answered.length, outsideScopeQuestions: outside.length,
    hitAt1: ratio(answered.filter(({ rank }) => rank === 1).length, answered.length),
    hitAt3: ratio(answered.filter(({ rank }) => rank > 0 && rank <= 3).length, answered.length),
    hitAt5: ratio(answered.filter(({ rank }) => rank > 0).length, answered.length),
    meanReciprocalRankAt5: ratio(answered.reduce((sum, { rank }) => sum + (rank ? 1 / rank : 0), 0), answered.length),
    outsideScopeAbstention: ratio(outside.filter(({ abstained }) => abstained).length, outside.length),
    answersAbstained: answered.filter(({ abstained }) => abstained).length,
    rows,
  };
}
