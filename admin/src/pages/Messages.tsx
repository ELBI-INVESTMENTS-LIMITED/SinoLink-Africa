import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { Chip, PageHead } from '../components/ui'

interface Tpl { type: string; audience: string; locale: string; title: string; body: string; custom: boolean }

// FR-NOT-06: every notification the platform sends, in English and Chinese, editable. A reworded message replaces the
// built-in text for that person type and language; "Put original back" removes the change.
export default function Messages() {
  const qc = useQueryClient()
  const [locale, setLocale] = useState<'en' | 'zh'>('en')
  const [editing, setEditing] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const { data, error, isLoading } = useQuery({ queryKey: ['templates'], queryFn: () => api<Tpl[]>('/admin/notification-templates') })
  const save = useMutation({
    mutationFn: (v: { t: Tpl; reset?: boolean }) => api('/admin/notification-templates', { method: 'PUT', body: JSON.stringify({ type: v.t.type, audience: v.t.audience, locale: v.t.locale, ...(v.reset ? { reset: true } : { title, body }) }) }),
    onSuccess: () => { setEditing(null); qc.invalidateQueries({ queryKey: ['templates'] }) },
  })
  const rows = (data ?? []).filter((t) => t.locale === locale)
  const id = (t: Tpl) => `${t.type}|${t.audience}|${t.locale}`

  return (
    <>
      <PageHead title="Messages" lede="The notifications people receive. Reword one and it applies from the next event." />
      <div className="tabs-row">
        <button className={locale === 'en' ? 'chip-btn on' : 'chip-btn'} onClick={() => setLocale('en')}>English</button>
        <button className={locale === 'zh' ? 'chip-btn on' : 'chip-btn'} onClick={() => setLocale('zh')}>中文</button>
      </div>
      {error && <p className="error" role="alert">{error.message}</p>}
      {save.error && <p className="error" role="alert">{save.error.message}</p>}
      {isLoading && <p className="muted">Loading…</p>}
      {rows.map((t) => (
        <section key={id(t)} className="card">
          <p style={{ marginTop: 0 }}><strong>{t.type}</strong> <Chip tone="blue">{t.audience.toLowerCase()}</Chip> {t.custom && <Chip tone="orange">reworded</Chip>}</p>
          {editing === id(t) ? (
            <>
              <div className="field"><label htmlFor={`t-${id(t)}`}>Title</label><input id={`t-${id(t)}`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} /></div>
              <div className="field"><label htmlFor={`b-${id(t)}`}>Message</label><input id={`b-${id(t)}`} value={body} onChange={(e) => setBody(e.target.value)} maxLength={500} /></div>
              <p className="muted" style={{ margin: '4px 0' }}>Preview, as it appears in the app</p>
              <div className="card" role="group" aria-label="Preview" style={{ background: 'var(--surface-2, #f4f6f8)', maxWidth: 420 }}>
                <p style={{ margin: 0 }}><strong>{title || '(no title)'}</strong></p>
                <p style={{ margin: '4px 0 0' }}>{body || '(no message)'}</p>
                <p className="muted" style={{ margin: '6px 0 0', fontSize: 12 }}>now · {title.length}/120 · {body.length}/500</p>
              </div>
              <div className="actions">
                <button className="btn accent" disabled={!title.trim() || !body.trim() || save.isPending} onClick={() => save.mutate({ t })}>Save</button>
                <button className="btn ghost" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </>
          ) : (
            <>
              <p style={{ marginBottom: 4 }}><strong>{t.title}</strong></p>
              <p className="muted" style={{ marginTop: 0 }}>{t.body}</p>
              <div className="actions">
                <button className="btn ghost" onClick={() => { setEditing(id(t)); setTitle(t.title); setBody(t.body) }}>Edit</button>
                {t.custom && <button className="btn ghost" disabled={save.isPending} onClick={() => save.mutate({ t, reset: true })}>Put original back</button>}
              </div>
            </>
          )}
        </section>
      ))}
    </>
  )
}
