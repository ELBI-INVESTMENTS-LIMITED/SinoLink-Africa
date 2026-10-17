import { useLocation } from 'react-router-dom'

export default function Placeholder() {
  const { pathname } = useLocation()
  return (
    <>
      <h2>{pathname.slice(1)}</h2>
      <p>Not built yet — arrives with its backend module.</p>
    </>
  )
}
