export const sources = [
  {
    id: 'ugep',
    title: 'Undergraduate Education Policy v1.1',
    version: 'Fall 2023',
    page: 'https://www.hec.gov.pk/english/policies/Pages/UGEP.aspx',
    url: 'https://www.hec.gov.pk/english/services/universities/HEDP/Documents/UGE-Policy.pdf',
    sha256: '46c2114774f5478d2e15916167344115a89d399a0549e448b04bfb3a8b6ea936',
    pages: 18,
    firstIndexedPage: 5,
    lastIndexedPage: 16,
  },
  {
    id: 'gep',
    title: 'Graduate Education Policy 2023',
    version: '2023 edition',
    page: 'https://www.hec.gov.pk/english/policies/Pages/GEP.aspx',
    url: 'https://www.hec.gov.pk/english/services/faculty/Plagiarism/Documents/Graduate-Education-Policy.pdf',
    sha256: '80f0417a835c85cc3def6742e94cb76af3bb25bf93422c8f04472383ea49264d',
    pages: 34,
    firstIndexedPage: 5,
    lastIndexedPage: 34,
  },
];

export const sourceById = new Map(sources.map((source) => [source.id, source]));

export function cite(passage) {
  const source = sourceById.get(passage.source);
  return {
    source: source.id,
    title: source.title,
    page: passage.page,
    url: source.url + '#page=' + passage.page,
  };
}
