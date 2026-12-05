import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'

type Kind = 'text' | 'number' | 'bool' | 'datetime'
interface Field { name: string; label: string; kind?: Kind; required?: boolean }
interface Resource { key: string; title: string; pk: string; fields: Field[] }

const ROLE_OPTIONS = ['AGENT', 'SUPPLIER', 'LOGISTICS', 'BUYER_INDIVIDUAL', 'BUYER_BUSINESS']

// Mirrors the writable fields in backend master-data.service.ts.
const RESOURCES: Resource[] = [
  { key: 'categories', title: 'Categories', pk: 'id', fields: [
    { name: 'nameEn', label: 'Name (EN)', required: true }, { name: 'nameZh', label: 'Name (ZH)', required: true },
    { name: 'sortOrder', label: 'Order', kind: 'number' }, { name: 'active', label: 'Active', kind: 'bool' }] },
  { key: 'countries', title: 'Countries', pk: 'code', fields: [
    { name: 'code', label: 'Code', required: true }, { name: 'name', label: 'Name', required: true },
    { name: 'dialCode', label: 'Dial code' }, { name: 'active', label: 'Active', kind: 'bool' }] },
  { key: 'cities', title: 'Cities', pk: 'id', fields: [
    { name: 'countryCode', label: 'Country code', required: true }, { name: 'name', label: 'City', required: true },
    { name: 'sortOrder', label: 'Order', kind: 'number' }, { name: 'active', label: 'Active', kind: 'bool' }] },
  { key: 'currencies', title: 'Currencies', pk: 'code', fields: [
    { name: 'code', label: 'Code', required: true }, { name: 'name', label: 'Name', required: true },
    { name: 'minorUnit', label: 'Minor unit', kind: 'number' }, { name: 'active', label: 'Active', kind: 'bool' }] },
  { key: 'fx-rates', title: 'FX rates', pk: 'id', fields: [
    { name: 'base', label: 'Base', required: true }, { name: 'quote', label: 'Quote', required: true },
    { name: 'rate', label: 'Rate', kind: 'number', required: true }, { name: 'asOf', label: 'As of', kind: 'datetime', required: true },
    { name: 'source', label: 'Source', required: true }] },
  { key: 'checklists', title: 'KYC checklists', pk: 'id', fields: [
    { name: 'role', label: 'Role', required: true }, { name: 'country', label: 'Country (* = all)' },
    { name: 'docType', label: 'Document', required: true }, { name: 'required', label: 'Required', kind: 'bool' },
    { name: 'sortOrder', label: 'Order', kind: 'number' }, { name: 'active', label: 'Active', kind: 'bool' }] },
]

type Row = Record<string, unknown>

function toBody(res: Resource, form: Record<string, string | boolean>) {
  const body: Row = {}
  for (const f of res.fields) {
    const v = form[f.name]
    if (v === undefined || v === '') continue
    body[f.name] = f.kind === 'number' ? Number(v) : f.kind === 'datetime' ? new Date(v as string).toISOString() : v
  }
  return body
}

function Editor({ res, row, onDone }: { res: Resource; row: Row | null; onDone: () => void }) {
  const qc = useQueryClient()
  const [form, setForm] = useState<Record<string, string | boolean>>(() =>
    Object.fromEntries(res.fields.map((f) => [f.name, f.kind === 'bool' ? (row?.[f.name] ?? true) as boolean : String(row?.[f.name] ?? '')])))
  const save = useMutation({
    mutationFn: () => {
      const body = toBody(res, form)
      return row
        ? api(`/admin/master/${res.key}/${encodeURIComponent(String(row[res.pk]))}`, { method: 'PUT', body: JSON.stringify(body) })
        : api(`/admin/master/${res.key}`, { method: 'POST', body: JSON.stringify(body) })
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['master', res.key] }); onDone() },
  })
  const submit = (e: FormEvent) => { e.preventDefault(); save.mutate() }

  return (
    <form className="card" onSubmit={submit}>
      <h3>{row ? 'Edit' : 'Add'} {res.title.toLowerCase()}</h3>
      {res.fields.map((f) => {
        const locked = !!row && f.name === res.pk
        return f.kind === 'bool' ? (
          <label key={f.name} className="check"><input type="checkbox" checked={!!form[f.name]} onChange={(e) => setForm({ ...form, [f.name]: e.target.checked })} /> {f.label}</label>
        ) : (
          <div className="field" key={f.name}>
            <label htmlFor={`m-${f.name}`}>{f.label}</label>
            {f.name === 'role' ? (
              <select id="m-role" required value={String(form.role)} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option value="">Select…</option>{ROLE_OPTIONS.map((r) => <option key={r}>{r}</option>)}
              </select>
            ) : (
              <input id={`m-${f.name}`} required={f.required} disabled={locked} step={f.kind === 'number' ? 'any' : undefined}
                type={f.kind === 'number' ? 'number' : f.kind === 'datetime' ? 'datetime-local' : 'text'}
                value={String(form[f.name])} onChange={(e) => setForm({ ...form, [f.name]: e.target.value })} />
            )}
          </div>
        )
      })}
      {save.error && <p className="error" role="alert">{save.error.message}</p>}
      <div className="actions"><button className="btn" disabled={save.isPending}>Save</button><button type="button" className="btn ghost" onClick={onDone}>Cancel</button></div>
    </form>
  )
}

export default function MasterData() {
  const { role } = useAuth()
  const canEdit = role === 'ADMIN_SUPER'
  const [res, setRes] = useState(RESOURCES[0])
  const [editing, setEditing] = useState<Row | 'new' | null>(null)
  const { data, error } = useQuery({ queryKey: ['master', res.key], queryFn: () => api<Row[]>(`/admin/master/${res.key}`) })

  return (
    <>
      <div className="head">
        <h2>Master data</h2>
        {canEdit && <button className="btn" onClick={() => setEditing('new')}>Add</button>}
      </div>
      <div className="tabs" role="tablist">
        {RESOURCES.map((r) => (
          <button key={r.key} role="tab" aria-selected={r.key === res.key} className={r.key === res.key ? 'tab on' : 'tab'}
            onClick={() => { setRes(r); setEditing(null) }}>{r.title}</button>
        ))}
      </div>
      {editing && <Editor key={editing === 'new' ? 'new' : String(editing[res.pk])} res={res} row={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
      <section className="card" style={{ marginTop: 16 }}>
        {error && <p className="error" role="alert">{error.message}</p>}
        <table>
          <thead><tr>{res.fields.map((f) => <th key={f.name}>{f.label}</th>)}<th></th></tr></thead>
          <tbody>
            {data?.map((row) => (
              <tr key={String(row[res.pk])}>
                {res.fields.map((f) => <td key={f.name}>{f.kind === 'bool' ? (row[f.name] ? 'Yes' : 'No') : String(row[f.name] ?? '')}</td>)}
                <td>{canEdit && <button className="btn ghost" onClick={() => setEditing(row)}>Edit</button>}</td>
              </tr>
            ))}
            {data?.length === 0 && <tr><td colSpan={res.fields.length + 1} className="muted">Nothing here yet.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  )
}
