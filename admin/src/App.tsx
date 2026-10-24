import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './lib/auth'
import Shell from './components/Shell'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Users from './pages/Users'
import Audit from './pages/Audit'
import Kyc from './pages/Kyc'
import MasterData from './pages/MasterData'
import Config from './pages/Config'
import Settings from './pages/Settings'
import Reports from './pages/Reports'
import Disputes from './pages/Disputes'
import Payments from './pages/Payments'
import Placeholder from './pages/Placeholder'

const queryClient = new QueryClient()

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<Shell />}>
              <Route index element={<Dashboard />} />
              {['orders'].map((p) => (
                <Route key={p} path={p} element={<Placeholder />} />
              ))}
              <Route path="reports" element={<Reports />} />
              <Route path="payments" element={<Payments />} />
              <Route path="disputes" element={<Disputes />} />
              <Route path="users" element={<Users />} />
              <Route path="audit" element={<Audit />} />
              <Route path="kyc" element={<Kyc />} />
              <Route path="master" element={<MasterData />} />
              <Route path="settings" element={<Settings />} />
              <Route path="config" element={<Config />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  )
}
