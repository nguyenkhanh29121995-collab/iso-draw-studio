/** Last line of defence: if rendering throws, show a calm screen with "Reload" instead of a blank
 *  page, and report the error (Admin → Audit log → Browser errors). The document itself is safe:
 *  autosave and the crash-recovery copy run outside React. */
import { Component, type ReactNode } from 'react';
import { t } from '../i18n';
import { reportError } from '../state/errorReport';

interface State { error: Error | null }

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };
  static getDerivedStateFromError(error: Error): State { return { error }; }
  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    const e = new Error(error.message); e.name = error.name;
    e.stack = (error.stack ?? '') + '\nComponent stack:' + (info.componentStack ?? '').slice(0, 1200);
    reportError('react', e);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="crash-screen" role="alert">
      <div className="crash-card">
        <h2>{t('Something went wrong')}</h2>
        <p>{t('The editor hit an unexpected error. Your diagram is saved on this device — reloading brings it back.')}</p>
        <pre>{this.state.error.message}</pre>
        <div className="acts">
          <button type="button" className="btn primary" onClick={() => location.reload()}>{t('Reload')}</button>
          <button type="button" className="btn" onClick={() => this.setState({ error: null })}>{t('Try to continue')}</button>
        </div>
      </div>
    </div>;
  }
}
