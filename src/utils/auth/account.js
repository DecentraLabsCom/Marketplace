"use client";
import { useEffect, useRef, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faSignOutAlt } from '@fortawesome/free-solid-svg-icons'
import { useUser } from '@/context/UserContext'
import devLog from '@/utils/dev/logger'

function formatAddress(address) {
  if (!address) return "Not connected";
  return `${address.slice(0, 6)}...${address.slice(-4)}`
}

/**
 * Account component for institutional authentication and logout.
 * @returns {JSX.Element} Account display and logout interface
 */
export default function Account() {
  const {
    isLoggedIn,
    isSSO,
    address,
    user,
    institutionRegistrationStatus,
    openPasskeyRegistration,
    logoutSSO,
  } = useUser();
  const [accountActionsOpen, setAccountActionsOpen] = useState(false)
  const accountDetailsRef = useRef(null)
  const canAddPasskey = Boolean(
    isLoggedIn &&
    isSSO &&
    institutionRegistrationStatus === 'registered' &&
    openPasskeyRegistration
  )
  const institutionName = user?.institutionName || user?.affiliation || user?.name
  const accountEmail = user?.email || user?.id || formatAddress(address)

  useEffect(() => {
    if (!accountActionsOpen) return undefined

    const closeOnOutsidePointer = (event) => {
      if (!accountDetailsRef.current?.contains(event.target)) {
        setAccountActionsOpen(false)
      }
    }
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') {
        setAccountActionsOpen(false)
        accountDetailsRef.current?.querySelector('button')?.focus()
      }
    }

    document.addEventListener('pointerdown', closeOnOutsidePointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [accountActionsOpen])

  const handleLogout = async () => {
    try {
      await logoutSSO();
    } catch (error) {
      devLog.log('Error during logout:', error);
      setTimeout(() => {
        window.location.href = "/";
      }, 500);
    }
  }

  return (
    <div className="flex items-center space-x-6 font-bold">
      {isLoggedIn && (
        canAddPasskey ? (
          <div
            ref={accountDetailsRef}
            className="relative flex flex-col items-center"
            onMouseEnter={() => setAccountActionsOpen(true)}
            onMouseLeave={() => setAccountActionsOpen(false)}
            onFocus={() => setAccountActionsOpen(true)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) {
                setAccountActionsOpen(false)
              }
            }}
          >
            <button
              type="button"
              className="flex flex-col items-center bg-transparent p-0 text-center hover:opacity-80 focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
              aria-expanded={accountActionsOpen}
              aria-controls="account-passkey-action"
              onClick={() => setAccountActionsOpen(true)}
            >
              <span className="text-sm text-hover-dark">{institutionName}</span>
              <span className="text-sm text-text-secondary">{accountEmail}</span>
            </button>
            <div
              id="account-passkey-action"
              role="dialog"
              aria-label="Account actions"
              aria-modal="false"
              aria-hidden={!accountActionsOpen}
              className={`absolute right-0 top-full z-50 origin-top-right pt-2 transition-all duration-150 ease-out ${
                accountActionsOpen
                  ? 'translate-y-0 scale-100 opacity-100 pointer-events-auto'
                  : 'translate-y-1 scale-95 opacity-0 pointer-events-none'
              }`}
            >
              <div className="rounded-lg border border-white/15 bg-slate-950 p-2 shadow-xl">
                <button
                  type="button"
                  title="Register a passkey for this device"
                  tabIndex={accountActionsOpen ? 0 : -1}
                  className="whitespace-nowrap rounded-md px-3 py-2 text-sm font-semibold text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
                  onClick={() => {
                    openPasskeyRegistration()
                    setAccountActionsOpen(false)
                  }}
                >
                  Add passkey
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="pointer-events-none flex flex-col items-center">
            <div className="text-sm text-hover-dark">{institutionName}</div>
            <div className="text-sm text-text-secondary">{accountEmail}</div>
          </div>
        )
      )}
      <button
        type="button"
        onClick={handleLogout}
        aria-label="Logout"
        title="Logout"
      >
        <FontAwesomeIcon icon={faSignOutAlt} className="text-brand font-semibold text-4xl
                hover:text-hover-dark" title="Logout"/>
      </button>
    </div>
  )
}
