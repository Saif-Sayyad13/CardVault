import { useState, useCallback } from 'react'
import type { Screen, VaultHandle } from './ui/types'
import { StorageProvider } from './ui/useStorage'
import { UnlockScreen } from './ui/UnlockScreen'
import { DashboardScreen } from './ui/DashboardScreen'
import { RecommendScreen } from './ui/RecommendScreen'
import { CardsScreen } from './ui/CardsScreen'

function AppShell() {
  const [screen, setScreen] = useState<Screen>('unlock')
  const [vaultHandle, setVaultHandle] = useState<VaultHandle | null>(null)
  const [vaultName, setVaultName] = useState<string | null>(null)

  const handleUnlock = useCallback((handle: VaultHandle) => {
    setVaultHandle(handle)
    setVaultName(handle.name)
    setScreen('dashboard')
  }, [])

  const handleLock = useCallback(() => {
    setVaultHandle(null)
    setVaultName(null)
    setScreen('unlock')
  }, [])

  const navigate = useCallback((target: Screen) => {
    setScreen(target)
  }, [])

  const renderScreen = () => {
    switch (screen) {
      case 'unlock':
        return <UnlockScreen onUnlock={handleUnlock} />
      case 'dashboard':
        return vaultHandle ? (
          <DashboardScreen
            onNavigate={navigate}
            onLock={handleLock}
            vaultName={vaultName}
          />
        ) : (
          <UnlockScreen onUnlock={handleUnlock} />
        )
      case 'recommend':
        return vaultHandle ? <RecommendScreen onBack={() => navigate('dashboard')} /> : null
      case 'cards':
        return vaultHandle ? <CardsScreen onBack={() => navigate('dashboard')} /> : null
      default:
        return null
    }
  }

  return (
    <div className="app" data-screen={screen}>
      {renderScreen()}
    </div>
  )
}

export default function App() {
  return (
    <StorageProvider>
      <AppShell />
    </StorageProvider>
  )
}
