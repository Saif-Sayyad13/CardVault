import { useState, useCallback, useEffect } from 'react'
import type { Screen, TabId, VaultHandle } from './ui/types'
import { StorageProvider, useStorage } from './ui/useStorage'
import { UnlockScreen } from './ui/UnlockScreen'
import { DashboardScreen } from './ui/DashboardScreen'
import { RecommendScreen } from './ui/RecommendScreen'
import { CardsScreen } from './ui/CardsScreen'
import { RadarScreen } from './ui/RadarScreen'
import { PointsScreen } from './ui/PointsScreen'
import { WalletScreen } from './ui/WalletScreen'

const IDLE_LOCK_MS = 5 * 60 * 1000
const HIDDEN_LOCK_MS = 30 * 1000

function AppShell() {
  const { lockVault } = useStorage()
  const [screen, setScreen] = useState<Screen>('unlock')
  const [vaultHandle, setVaultHandle] = useState<VaultHandle | null>(null)
  const [vaultName, setVaultName] = useState<string | null>(null)
  const [privacyMode, setPrivacyMode] = useState(false)
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null)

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

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    void navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        if (reg.waiting) setWaitingWorker(reg.waiting)
        reg.addEventListener('updatefound', () => {
          const next = reg.installing
          if (!next) return
          next.addEventListener('statechange', () => {
            if (next.state === 'installed' && navigator.serviceWorker.controller) {
              setWaitingWorker(next)
            }
          })
        })
      })
      .catch(() => {
        // Ignore registration errors in dev mode
      })
  }, [])

  useEffect(() => {
    if (!vaultHandle) return
    let idleTimer = window.setTimeout(() => {
      void lockVault().then(() => handleLock())
    }, IDLE_LOCK_MS)
    let hiddenTimer: number | null = null

    const resetIdleTimer = () => {
      window.clearTimeout(idleTimer)
      idleTimer = window.setTimeout(() => {
        void lockVault().then(() => handleLock())
      }, IDLE_LOCK_MS)
    }

    const onVisibilityChange = () => {
      if (document.hidden) {
        hiddenTimer = window.setTimeout(() => {
          void lockVault().then(() => handleLock())
        }, HIDDEN_LOCK_MS)
      } else if (hiddenTimer !== null) {
        window.clearTimeout(hiddenTimer)
        hiddenTimer = null
      }
    }

    window.addEventListener('pointerdown', resetIdleTimer)
    window.addEventListener('keydown', resetIdleTimer)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.clearTimeout(idleTimer)
      if (hiddenTimer !== null) window.clearTimeout(hiddenTimer)
      window.removeEventListener('pointerdown', resetIdleTimer)
      window.removeEventListener('keydown', resetIdleTimer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [vaultHandle, lockVault, handleLock])

  const navigate = useCallback((target: Screen) => {
    setScreen(target)
  }, [])

  const openTab = (tab: TabId) => {
    switch (tab) {
      case 'which-card':
        setScreen('recommend')
        break
      case 'dashboard':
        setScreen('dashboard')
        break
      case 'radar':
        setScreen('radar')
        break
      case 'points':
        setScreen('points')
        break
      case 'wallet':
        setScreen('wallet')
        break
    }
  }

  const activeTab: TabId =
    screen === 'recommend'
      ? 'which-card'
      : screen === 'radar'
        ? 'radar'
        : screen === 'points'
          ? 'points'
          : screen === 'wallet' || screen === 'cards'
            ? 'wallet'
            : 'dashboard'

  const renderScreen = () => {
    if (!vaultHandle || screen === 'unlock') {
      return <UnlockScreen onUnlock={handleUnlock} />
    }
    switch (screen) {
      case 'dashboard':
        return (
          <DashboardScreen
            onNavigate={navigate}
            onLock={handleLock}
            vaultName={vaultName}
            privacyMode={privacyMode}
          />
        )
      case 'recommend':
        return <RecommendScreen onBack={() => navigate('dashboard')} privacyMode={privacyMode} />
      case 'cards':
        return <CardsScreen onBack={() => navigate('dashboard')} />
      case 'radar':
        return <RadarScreen privacyMode={privacyMode} />
      case 'points':
        return <PointsScreen privacyMode={privacyMode} />
      case 'wallet':
        return (
          <WalletScreen
            privacyMode={privacyMode}
            onTogglePrivacy={() => setPrivacyMode((p) => !p)}
            onOpenCards={() => navigate('cards')}
            onLock={handleLock}
          />
        )
      default:
        return null
    }
  }

  return (
    <div className="app" data-screen={screen} data-privacy={privacyMode ? 'masked' : 'visible'}>
      {waitingWorker && (
        <div className="split-banner" role="status">
          <span>A verified offline update is staged.</span>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              waitingWorker.postMessage({ type: 'APPROVE_UPDATE' })
              setWaitingWorker(null)
              window.location.reload()
            }}
          >
            Approve update
          </button>
        </div>
      )}
      {renderScreen()}
      {vaultHandle && (
        <nav className="bottom-tabs" aria-label="Primary navigation">
          <button
            type="button"
            aria-current={activeTab === 'which-card' ? 'page' : undefined}
            onClick={() => openTab('which-card')}
          >
            Which Card
          </button>
          <button
            type="button"
            aria-current={activeTab === 'dashboard' ? 'page' : undefined}
            onClick={() => openTab('dashboard')}
          >
            Dashboard
          </button>
          <button
            type="button"
            aria-current={activeTab === 'radar' ? 'page' : undefined}
            onClick={() => openTab('radar')}
          >
            Radar
          </button>
          <button
            type="button"
            aria-current={activeTab === 'points' ? 'page' : undefined}
            onClick={() => openTab('points')}
          >
            Points
          </button>
          <button
            type="button"
            aria-current={activeTab === 'wallet' ? 'page' : undefined}
            onClick={() => openTab('wallet')}
          >
            Wallet
          </button>
        </nav>
      )}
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
