import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'

interface Setting { key: string; value: Record<string, unknown>; version: number; updatedAt: string }

// Generic key/value editor over ConfigSetting (FR-ADM-05/06 settings, FR-EXT-03 flags).
// Dedicated fee-rule and master-data screens arrive with their tables.
export default function Config() {
  const qc = useQueryClient()
  const { data, error } = useQuery({ queryKey: ['config'], queryFn: () => api<Setting[]>('/admin/config') })
  const [key, setKey] = useState('')
  const [json, setJson] = useState('{}')
  const [parseError, setParseError] = useState('')

  const save = useMutation({
    mutationFn: ({ k, v }: { k: string; v: unknown }) => api(`/admin/config/${encodeURIComponent(k)}`, { method: 'PUT', body: JSON.stringify({ value: v }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['config'] }),
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    try {
      const v = JSON.parse(json)
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Value must be a JSON object')
      setParseError('')
      save.mutate({ k: key.trim(), v })
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Invalid JSON')
    }
  }

  return (
    <>
      <h2>Configuration</h2>
      <form className="card" onSubmit={submit}>
        <div className="field"><label htmlFor="ck">Key</label><input id="ck" required pattern="[a-z0-9._-]+" title="lowercase letters, digits, . _ -" value={key} onChange={(e) => setKey(e.target.value)} /></div>
        <div className="field"><label htmlFor="cv">Value (JSON object)</label><textarea id="cv" rows={5} value={json} onChange={(e) => setJson(e.target.value)} spellCheck={false} /></div>
        {(parseError || save.error) && <p className="error" role="alert">{parseError || save.error?.message}</p>}
        <button className="btn" disabled={save.isPending}>Save</button>
      </form>
      <section className="card" style={{ marginTop: 16 }}>
        {error && <p className="error" role="alert">{error.message}</p>}
        <table>
          <thead><tr><th>Key</th><th>Value</th><th>Version</th><th></th></tr></thead>
          <tbody>
            {data?.map((s) => (
              <tr key={s.key}>
                <td><code>{s.key}</code></td>
                <td><code>{JSON.stringify(s.value)}</code></td>
                <td>v{s.version}</td>
                <td><button className="btn ghost" onClick={() => { setKey(s.key); setJson(JSON.stringify(s.value, null, 2)) }}>Edit</button></td>
              </tr>
            ))}
            {data?.length === 0 && <tr><td colSpan={4} className="muted">No settings yet.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  )
}
