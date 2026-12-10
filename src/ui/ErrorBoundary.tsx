import { Component, type ReactNode } from 'react';
import { translate } from '../i18n/i18n';
import { getLang } from '../services/device';

/** If a screen crashes, show a clear message and a Reload button instead of a blank page. Data is safe in the database. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    const lang = getLang();
    return (
      <div className="flex min-h-[60dvh] flex-col items-center justify-center gap-4 p-6 text-center" role="alert">
        <p className="text-xl font-bold">{translate(lang, 'common.error', { msg: this.state.error.message })}</p>
        <p className="text-gray-700">{translate(lang, 'common.crashHint')}</p>
        <button type="button" className="h-14 rounded-xl bg-brand px-6 text-lg font-bold text-white" onClick={() => window.location.reload()}>
          {translate(lang, 'common.reload')}
        </button>
      </div>
    );
  }
}
