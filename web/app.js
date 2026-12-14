const form = document.querySelector('#search-form');
const question = document.querySelector('#question');
const scope = document.querySelector('#scope');
const results = document.querySelector('#results');
const selections = document.querySelector('#selections');
const status = document.querySelector('#status');
const sources = document.querySelector('#sources');
const mode = document.querySelector('#mode');
const submit = form.querySelector('button[type=submit]');
let active;

function text(tag, value, className) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  return node;
}

function sourceLink(title, url, className) {
  const link = text('a', title, className);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function showPassage(entry) {
  const card = document.createElement('article');
  card.className = 'passage';
  const heading = entry.heading || entry.title;
  card.append(
    text('p', entry.id + ' · ' + entry.title, 'source-label'),
    text('h3', heading),
    text('blockquote', entry.excerpt + (entry.truncated ? ' …' : '')),
    sourceLink('Open PDF page ' + entry.page + ' ↗', entry.url, 'citation'),
  );
  return card;
}

async function loadLibrary() {
  try {
    const response = await fetch('/api/sources');
    if (!response.ok) throw new Error('Source library unavailable');
    const library = await response.json();
    for (const source of library.sources) {
      const item = document.createElement('li');
      item.append(text('span', source.version, 'source-label'), sourceLink(source.title + ' ↗', source.page));
      sources.append(item);
    }
    mode.textContent = library.model ? 'Quote selection enabled: ' + library.model : 'Source passages are ranked locally.';
  } catch {
    mode.textContent = 'The source library is unavailable.';
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  active?.abort();
  const request = active = new AbortController();
  selections.replaceChildren();
  results.replaceChildren();
  status.textContent = 'Searching indexed policies…';
  submit.disabled = true;
  try {
    const response = await fetch('/api/ask', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: question.value.trim(), scope: scope.value }), signal: request.signal,
    });
    const answer = await response.json();
    if (!response.ok) throw new Error(answer.error ?? 'Search failed.');
    if (request.signal.aborted) return;
    if (answer.status === 'abstained') {
      status.textContent = answer.message;
      return;
    }
    status.textContent = answer.evidence.length + ' cited passage' + (answer.evidence.length === 1 ? '' : 's') +
      (answer.modelStatus ? '. Showing source passages.' : '.');
    if (answer.selected?.length) {
      selections.append(text('h3', 'Selected source lines'));
      for (const entry of answer.selected) {
        const quote = document.createElement('blockquote');
        quote.append(text('p', entry.quote), sourceLink(entry.sourceId + ' · page ' + entry.page, entry.url));
        selections.append(quote);
      }
    }
    results.append(...answer.evidence.map(showPassage));
  } catch (error) {
    if (!request.signal.aborted) status.textContent = error.message;
  } finally {
    if (active === request) submit.disabled = false;
  }
});

for (const button of document.querySelectorAll('[data-question]')) {
  button.addEventListener('click', () => {
    question.value = button.dataset.question;
    scope.value = 'all';
    form.requestSubmit();
  });
}
loadLibrary();
