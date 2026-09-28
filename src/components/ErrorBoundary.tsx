import React from 'react';

type ErrorBoundaryState = { error: Error | null };

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Chess app crashed:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className='crash-screen'>
          <h2>Something went wrong</h2>
          <pre className='crash-detail'>{this.state.error.message}</pre>
          <button className='btn btn-primary' onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
