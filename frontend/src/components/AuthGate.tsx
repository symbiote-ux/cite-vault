'use client';

import { useState, type FormEvent } from 'react';
import { FileText, Lock } from 'lucide-react';
import { getSupabaseBrowser } from '@/lib/supabase';

export function AuthGate() {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setLoading(true);

    try {
      const supabase = getSupabaseBrowser();
      if (mode === 'signin') {
        const { error: signInErr } = await supabase.auth.signInWithPassword({ email, password });
        if (signInErr) throw signInErr;
      } else {
        const { data, error: signUpErr } = await supabase.auth.signUp({ email, password });
        if (signUpErr) throw signUpErr;
        if (!data.session) {
          setMessage('Account created. Check your email to confirm, then sign in.');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-md bg-card border border-outline-variant rounded-2xl p-6 sm:p-8 shadow-[var(--shadow-ambient)]">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="h-9 w-9 rounded-xl bg-char text-white flex items-center justify-center">
            <FileText className="h-4 w-4" />
          </div>
          <div>
            <h1 className="font-serif text-xl font-semibold tracking-tight text-foreground">
              ViralLens
            </h1>
            <p className="text-xs text-on-surface-variant">
              Private, citation-backed document Q&amp;A
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 bg-card-inset rounded-xl mb-6">
          <button
            type="button"
            onClick={() => setMode('signin')}
            className={`py-2 text-sm font-medium rounded-lg transition-colors ${
              mode === 'signin'
                ? 'bg-card text-foreground shadow-xs'
                : 'text-on-surface-variant hover:text-foreground'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => setMode('signup')}
            className={`py-2 text-sm font-medium rounded-lg transition-colors ${
              mode === 'signup'
                ? 'bg-card text-foreground shadow-xs'
                : 'text-on-surface-variant hover:text-foreground'
            }`}
          >
            Create account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-xs font-medium text-foreground mb-1.5">
              Email
            </label>
            <input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              className="w-full rounded-xl border border-outline-variant bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-on-surface-variant/60 focus:outline-none focus:border-char"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-xs font-medium text-foreground mb-1.5">
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="w-full rounded-xl border border-outline-variant bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-on-surface-variant/60 focus:outline-none focus:border-char"
            />
          </div>

          {error && (
            <p className="text-xs text-error bg-error-container px-3 py-2 rounded-lg">{error}</p>
          )}
          {message && (
            <p className="text-xs text-success bg-success-container px-3 py-2 rounded-lg">
              {message}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-xl bg-char text-white text-sm font-medium hover:bg-char-2 disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
          >
            <Lock className="h-3.5 w-3.5" />
            {loading ? 'Please wait...' : mode === 'signin' ? 'Sign in' : 'Sign up'}
          </button>
        </form>
      </div>
    </div>
  );
}
