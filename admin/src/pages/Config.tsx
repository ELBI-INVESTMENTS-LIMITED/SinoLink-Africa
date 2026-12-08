import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'

interface Setting { key: string; value: Record<string, unknown>; version: number; updatedAt: string }

// Generic key/value editor over ConfigSetting (FR-ADM-05/06 settings, FR-EXT-03 flags).
// The marketplace rules card writes the keys the quotation, request-expiry and routing code read.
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

  const [sample, setSample] = useState('100000')
  const [simCat, setSimCat] = useState('')
  const sim = useMutation({
    mutationFn: () => api<{ source: string; bps: number; minMinor: string; maxMinor: string | null; subtotalMinor: string; feeMinor: string; totalMinor: string }>('/admin/fees/simulate', { method: 'POST', body: JSON.stringify({ subtotalMinor: sample.trim(), ...(simCat.trim() ? { categoryId: simCat.trim() } : {}) }) }),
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

  const current = (k: string) => data?.find((s) => s.key === k)?.value
  const fee = current('fee.quotation') as { bps?: number; minMinor?: string; maxMinor?: string } | undefined
  const expiry = current('request.expiry') as { days?: number } | undefined
  const routing = current('routing.maxProviders') as { max?: number } | undefined

  function saveRules(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const num = (n: string) => String(f.get(n) ?? '').trim()
    const max = num('feeMax')
    save.mutate({ k: 'fee.quotation', v: { bps: Math.round(Number(num('feePct')) * 100), minMinor: num('feeMin') || '0', ...(max ? { maxMinor: max } : {}) } })
    save.mutate({ k: 'request.expiry', v: { days: Number(num('days')) } })
    save.mutate({ k: 'routing.maxProviders', v: { max: Number(num('providers')) } })
  }

  const retention = useQuery({ queryKey: ['retention'], queryFn: () => api<{ policy: { auditYears: number; transactionYears: number; note: string }; audit: { total: number; pastRetention: number }; orders: { total: number; finishedPastRetention: number }; ledger: { pastRetention: number } }>('/admin/retention') })
  const rt = retention.data

  return (
    <>
      <h2>Configuration</h2>
      {rt && (
        <section className="card" style={{ marginBottom: 16 }}>
          <h3 style={{ marginTop: 0 }}>Record retention</h3>
          <p>Audit records are kept for {rt.policy.auditYears} years and orders, payments and the ledger for {rt.policy.transactionYears}. Nothing is deleted automatically.</p>
          <p className="muted">Past the period now: {rt.audit.pastRetention} of {rt.audit.total} audit records, {rt.orders.finishedPastRetention} of {rt.orders.total} finished orders, {rt.ledger.pastRetention} ledger entries. {rt.policy.note}</p>
        </section>
      )}
      <form className="card" onSubmit={saveRules} key={data ? 'loaded' : 'loading'} style={{ marginBottom: 16 }}>
        <h3>Marketplace rules</h3>
        <div className="field"><label htmlFor="fp">Platform fee (% of quotation subtotal)</label><input id="fp" name="feePct" type="number" step="0.01" min="0" max="100" required defaultValue={fee?.bps !== undefined ? fee.bps / 100 : 3} /></div>
        <div className="field"><label htmlFor="fmin">Minimum fee (minor units, for example cents)</label><input id="fmin" name="feeMin" inputMode="numeric" pattern="[0-9]{1,15}" defaultValue={fee?.minMinor ?? '0'} /></div>
        <div className="field"><label htmlFor="fmax">Maximum fee (minor units, optional)</label><input id="fmax" name="feeMax" inputMode="numeric" pattern="[0-9]{1,15}" defaultValue={fee?.maxMinor ?? ''} /></div>
        <div className="field"><label htmlFor="days">Request lifetime (days)</label><input id="days" name="days" type="number" min="1" max="90" required defaultValue={expiry?.days ?? 14} /></div>
        <div className="field"><label htmlFor="prov">Providers each request is sent to</label><input id="prov" name="providers" type="number" min="1" max="100" required defaultValue={routing?.max ?? 10} /></div>
        <button className="btn" disabled={save.isPending}>Save rules</button>
      </form>
      <section className="card" style={{ marginBottom: 16 }} aria-label="Fee simulator">
        <h3 style={{ marginTop: 0 }}>Try a platform fee</h3>
        <p className="muted">Shows the fee a quotation would carry today, using the saved rules. Change a rule, save it, then try again.</p>
        <div className="field"><label htmlFor="simamt">Sample subtotal (minor units, for example cents)</label><input id="simamt" inputMode="numeric" pattern="[0-9]{1,15}" value={sample} onChange={(e) => setSample(e.target.value)} /></div>
        <div className="field"><label htmlFor="simcat">Category id (optional, to try a category rule)</label><input id="simcat" value={simCat} onChange={(e) => setSimCat(e.target.value)} /></div>
        <button className="btn" type="button" disabled={sim.isPending || !/^[0-9]{1,15}$/.test(sample.trim())} onClick={() => sim.mutate()}>Calculate</button>
        {sim.error && <p className="error" role="alert">{sim.error.message}</p>}
        {sim.data && (
          <p role="status">Fee {sim.data.feeMinor} on {sim.data.subtotalMinor}, total {sim.data.totalMinor}. Rule: {sim.data.bps / 100}%{sim.data.minMinor !== '0' ? `, minimum ${sim.data.minMinor}` : ''}{sim.data.maxMinor ? `, maximum ${sim.data.maxMinor}` : ''} ({sim.data.source === 'tier' ? 'a category or provider-type tier' : sim.data.source === 'base' ? 'the base rule' : 'the built-in default, nothing saved yet'}).</p>
        )}
      </section>
      <form className="card" onSubmit={submit}>
        <p className="muted">Large payouts need a second finance administrator. Set the amounts, in each currency's smallest unit, under the key <code>payout.dualApproval</code>, for example <code>{'{ "USD": 500000, "default": 2000000 }'}</code>. A currency with no figure and no default is paid on one approval. Until you set it, USD from 5,000 and CNY from 35,000 need two.</p>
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
