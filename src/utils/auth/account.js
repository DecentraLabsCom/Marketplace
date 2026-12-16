"use client";
import { useEffect, useRef, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faSignOutAlt } from '@fortawesome/free-solid-svg-icons'
import { useUser } from '@/context/UserContext'
import { getRoleDisplayName } from '@/utils/auth/roleValidation'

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
    isLoggingOut,
    isSSO,
    address,
    user,
    institutionRegistrationStatus,
    isAddingPasskey,
    openPasskeyRegistration,
    logoutSSO,
  } = useUser();
  const [logoutFailed, setLogoutFailed] = useState(false)
  const [accountActionsOpen, setAccountActionsOpen] = useState(false)
  const accountDetailsRef = useRef(null)
  const accountTriggerRef = useRef(null)
  const suppressAccountActionsRef = useRef(false)
  const hoverTimerRef = useRef(null)
  const canAddPasskey = Boolean(
    isLoggedIn &&
    isSSO &&
    institutionRegistrationStatus === 'registered' &&
    openPasskeyRegistration
  )
  const institutionName = user?.institutionName || user?.affiliation || user?.name
  const accountEmail = typeof user?.email === 'string' ? user.email.trim() : ''
  const accountRole = [user?.scopedRole, user?.role]
    .find((role) => typeof role === 'string' && role.trim())
  const accountSubtitle = accountEmail || (
    isSSO && accountRole
      ? getRoleDisplayName(accountRole.trim())
      : user?.id || formatAddress(address)
  )

  const clearHoverTimer = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
  }

  const scheduleAccountActions = (open) => {
    clearHoverTimer()
    hoverTimerRef.current = window.setTimeout(() => {
      setAccountActionsOpen(open)
      hoverTimerRef.current = null
    }, 120)
  }

  useEffect(() => {
    if (!accountActionsOpen) return undefined

    const closeOnOutsidePointer = (event) => {
      if (!accountDetailsRef.current?.contains(event.target)) {
        if (hoverTimerRef.current !== null) {
          window.clearTimeout(hoverTimerRef.current)
          hoverTimerRef.current = null
        }
        setAccountActionsOpen(false)
      }
    }
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') {
        if (hoverTimerRef.current !== null) {
          window.clearTimeout(hoverTimerRef.current)
          hoverTimerRef.current = null
        }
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

  useEffect(() => {
    if (isAddingPasskey || !suppressAccountActionsRef.current) return

    // Keep the menu closed if the modal closes while the pointer is still over it.
    if (!accountDetailsRef.current?.matches(':hover')) {
      suppressAccountActionsRef.current = false
    }
  }, [isAddingPasskey])

  useEffect(() => () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current)
    }
  }, [])

  const handleLogout = async () => {
    setLogoutFailed(false)
    try {
      setLogoutFailed(await logoutSSO() === false)
    } catch {
      setLogoutFailed(true)
    }
  }

  return (
    <div className="flex items-center space-x-6 font-bold">
      {isLoggedIn && (
        canAddPasskey ? (
          <div
            ref={accountDetailsRef}
            className="relative z-50 flex w-max flex-col items-center"
            onMouseEnter={() => {
              if (!suppressAccountActionsRef.current) scheduleAccountActions(true)
            }}
            onMouseLeave={() => {
              scheduleAccountActions(false)
              if (!isAddingPasskey) suppressAccountActionsRef.current = false
            }}
            onFocus={(event) => {
              if (
                suppressAccountActionsRef.current ||
                event.target !== accountTriggerRef.current
              ) return
              clearHoverTimer()
              setAccountActionsOpen(true)
            }}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) {
                clearHoverTimer()
                setAccountActionsOpen(false)
              }
            }}
          >
            <button
              ref={accountTriggerRef}
              type="button"
              className="flex w-full flex-col items-center bg-header-bg px-3 py-1.5 text-center transition-colors hover:bg-hover-dark/5 focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
              aria-expanded={accountActionsOpen}
              aria-controls="account-passkey-action"
              onClick={() => {
                clearHoverTimer()
                setAccountActionsOpen(true)
              }}
            >
              <span className="text-sm text-hover-dark">{institutionName}</span>
              <span className="text-sm text-text-secondary">{accountSubtitle}</span>
            </button>
            <div
              id="account-passkey-action"
              role="dialog"
              aria-label="Account actions"
              aria-modal="false"
              aria-hidden={!accountActionsOpen}
              className={`absolute right-0 top-full z-50 w-full origin-top transition-all duration-200 ease-out ${
                accountActionsOpen
                  ? 'translate-y-0 scale-y-100 opacity-100 pointer-events-auto'
                  : '-translate-y-1 scale-y-95 opacity-0 pointer-events-none'
              }`}
            >
              <div className="w-full rounded-b-md border border-t-0 border-hover-dark/15 bg-header-bg shadow-md">
                <button
                  type="button"
                  title="Register a passkey for this device"
                  tabIndex={accountActionsOpen ? 0 : -1}
                  className="w-full px-3 py-2 text-center text-sm font-semibold text-hover-dark transition-colors hover:bg-hover-dark/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
                  onClick={() => {
                    clearHoverTimer()
                    suppressAccountActionsRef.current = true
                    setAccountActionsOpen(false)
                    openPasskeyRegistration()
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
            <div className="text-sm text-text-secondary">{accountSubtitle}</div>
          </div>
        )
      )}
      {logoutFailed && (
        <span role="alert" className="max-w-56 text-sm text-red-600">
          Could not confirm sign-out. Please try again.
        </span>
      )}
      <button
        type="button"
        data-sso-logout
        disabled={isLoggingOut}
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
