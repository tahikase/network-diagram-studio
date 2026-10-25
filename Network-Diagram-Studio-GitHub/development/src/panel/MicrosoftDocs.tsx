import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n/useT';
import { searchAzureArticles, type LearnArticle } from './learn-search';

type SearchState = { status: 'idle' | 'loading' } | { status: 'error'; error: string } |
  { status: 'ready'; query: string; articles: LearnArticle[] };

export function MicrosoftDocs() {
  const t = useT(), titleId = useId(), descriptionId = useId(), inputId = useId();
  const [open, setOpen] = useState(false), [query, setQuery] = useState('');
  const [search, setSearch] = useState<SearchState>({ status: 'idle' });
  const dialog = useRef<HTMLDialogElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null), request = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    const element = dialog.current!, returnTo = trigger.current;
    element.showModal();
    input.current?.focus({ preventScroll: true });
    return () => {
      request.current?.abort();
      element.close();
      if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    };
  }, [open]);

  const close = () => {
    request.current?.abort();
    request.current = null;
    setSearch(current => current.status === 'loading' ? { status: 'idle' } : current);
    setOpen(false);
  };
  const submit = async (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const keywords = query.trim();
    if (!keywords) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSearch({ status: 'loading' });
    try {
      const found = await searchAzureArticles(keywords, controller.signal);
      if (!controller.signal.aborted && request.current === controller) {
        setSearch({ status: 'ready', query: keywords, articles: found });
      }
    } catch (error) {
      if (!controller.signal.aborted && request.current === controller) {
        console.error('Microsoft Learn documentation search failed.', error);
        setSearch({ status: 'error', error: error instanceof Error && error.message === 'Microsoft Learn search timed out.'
          ? 'Microsoft Learn search timed out. Please try again.'
          : 'Could not search Microsoft Learn. Check your connection and try again.' });
      }
    } finally {
      if (request.current === controller) request.current = null;
    }
  };

  return <>
    <button ref={trigger} type="button" className="nds-header-button" data-nds-microsoft-docs
      title={t('Search Azure documentation')} aria-haspopup="dialog" aria-expanded={open}
      aria-controls="nds-microsoft-docs" onClick={() => setOpen(true)}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 5v16 M12 5C9 2 4 2 2 3v16c3-1 7-1 10 2 3-3 7-3 10-2V3c-2-1-7-1-10 2Z" />
      </svg>
      {t('Microsoft Docs')}
    </button>
    {open && createPortal(<dialog ref={dialog} id="nds-microsoft-docs"
      className="nds-modal nds-docs-dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId}
      onKeyDown={event => event.stopPropagation()}
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
      }}>
      <header className="nds-docs-heading">
        <div>
          <h2 id={titleId}>{t('Search Azure documentation')}</h2>
          <p id={descriptionId}>{t('Azure-focused search across Microsoft Learn, including guides, CLI, SDKs and API references.')}</p>
        </div>
        <button type="button" className="nds-search-close" aria-label={t('Close')} title={t('Close')} onClick={close}>
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="m5 5 10 10M15 5 5 15" />
          </svg>
        </button>
      </header>
      <form className="nds-docs-form" onSubmit={event => { void submit(event); }}>
        <label htmlFor={inputId}>{t('Search keywords')}</label>
        <div>
          <input ref={input} id={inputId} type="search" required maxLength={240} autoComplete="off"
            spellCheck={false} value={query} onChange={event => setQuery(event.target.value)}
            placeholder={t('For example: Azure Storage SDK')} data-nds-docs-query />
          <button type="submit" className="nds-docs-submit" disabled={!query.trim() || search.status === 'loading'}>
            {t(search.status === 'loading' ? 'Searching...' : 'Search')}
          </button>
        </div>
      </form>
      <div className="nds-docs-results nds-scroll" aria-busy={search.status === 'loading'}>
        {search.status === 'idle' && <p role="status">{t('Enter keywords to see article titles and links.')}</p>}
        {search.status === 'loading' && <p role="status">{t('Searching Microsoft Learn...')}</p>}
        {search.status === 'error' && <p role="alert">{t(search.error)}</p>}
        {search.status === 'ready' && <>
          <p role="status">{t('Articles: {count}').replace('{count}', String(search.articles.length))}
            {' · '}{t('Results for "{query}"').replace('{query}', search.query)}</p>
          {search.articles.length ? <ul aria-label={t('Search results')}>
            {search.articles.map(article => <li key={article.url}>
              <a href={article.url} target="_blank" rel="noopener noreferrer">
                <strong>{article.title}</strong><span>{article.url}</span>
              </a>
            </li>)}
          </ul> : <p>{t('No matching Microsoft Learn articles. Try different keywords.')}</p>}
        </>}
      </div>
      <footer className="nds-docs-footer">
        {t('Internet required. Only your search keywords are sent to Microsoft Learn; your diagram stays local.')}
      </footer>
    </dialog>, document.fullscreenElement ?? document.body)}
  </>;
}
