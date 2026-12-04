import React, { useEffect, useState, useMemo, useRef } from 'react'
import Link from 'next/link'
import { Container, Stack } from '@/components/ui'
import Modal from '@/components/ui/Modal'
import { useUser } from '@/context/UserContext'
import { useNotifications } from '@/context/NotificationContext'
import { 
  useUserBookingsDashboard,
  useCancelBooking, 
  useCancelReservationRequest 
} from '@/hooks/booking/useBookings'
import AccessControl from '@/components/auth/AccessControl'
import { DashboardSectionSkeleton } from '@/components/skeletons'
import CalendarWithBookings from '@/components/booking/CalendarWithBookings'
import DashboardHeader from '@/components/dashboard/user/DashboardHeader'
import ActiveBookingSection from '@/components/dashboard/user/ActiveBookingSection'
import BookingSummarySection from '@/components/dashboard/user/BookingSummarySection'
import BookingsList from '@/components/dashboard/user/BookingsList'
import CreditAccountPanel from '@/components/dashboard/user/CreditAccountPanel'
import { mapBookingsForCalendar } from '@/utils/booking/calendarBooking'
import { canFetchUserBookings } from '@/utils/auth/bookingAccess'
import { hasInstitutionRegistrationPrivilege } from '@/utils/auth/roleValidation'
import { CreditCard, KeyRound } from 'lucide-react'
import devLog from '@/utils/dev/logger'
import useCurrentTime from '@/hooks/useCurrentTime'
import {
  notifyUserDashboardAlreadyCanceled,
  notifyUserDashboardCancellationProcessing,
  notifyUserDashboardCancellationSubmitted,
  notifyUserDashboardCancellationFailed,
  notifyUserDashboardCancellationRejected,
  notifyUserDashboardMissingBookingSelection,
} from '@/utils/notifications/userDashboardToasts'

/**
 * User dashboard page component
 * Displays user's bookings, active labs, calendar, and provides booking management
 * @returns {JSX.Element} Complete user dashboard with access control, bookings list, calendar, and actions
 */
export default function UserDashboard() {
  const {
    user,
    isLoggedIn,
    isSSO,
    isProvider,
    isProviderLoading,
    institutionRegistrationStatus,
    openPasskeyRegistration,
    address,
  } = useUser();
  const institutionName = user?.institutionName || user?.organizationName || user?.affiliation || null;
  const isInstitutionUnregistered =
    isSSO && institutionRegistrationStatus === 'unregistered';
  const canViewProviderCreditDetails =
    isProvider &&
    !isProviderLoading &&
    hasInstitutionRegistrationPrivilege(user);
  
  // Institutional bookings are resolved through backend/API queries only.
  const hasResolvedInstitutionStatus =
    Boolean(institutionRegistrationStatus) && institutionRegistrationStatus !== 'checking';
  const canFetchBookings =
    canFetchUserBookings({ isLoggedIn, isSSO }) &&
    hasResolvedInstitutionStatus &&
    !isInstitutionUnregistered;
  const { 
    data: userBookingsData, 
    isLoading: bookingsLoading, 
    isError: bookingsError,
    error: bookingsErrorDetails,
    meta: bookingsMeta,
    refetch: refetchBookings,
  } = useUserBookingsDashboard({
    includeLabDetails: true, // ✅ Enable lab details since we need lab.name in bookingInfo
    queryOptions: {
      enabled: canFetchBookings,
      staleTime: 5 * 60 * 1000, // 5 minutes - more dynamic bookings
      refetchOnMount: 'always',
      refetchOnWindowFocus: 'always',
      // No need to pass isSSO - hook forces API mode internally for architectural reasons
    }
  });

  // Extract bookings array from composed service response
  const userBookings = useMemo(() => 
    userBookingsData?.bookings || [], 
    [userBookingsData?.bookings]
  );
  const bookingErrorInfo = userBookingsData?.errorInfo || bookingsMeta || {};
  const hasPartialBookingFailures = Boolean(
    bookingErrorInfo.hasPartialErrors || bookingErrorInfo.hasPartialFailures
  );

  const formatLastSuccessfulUpdate = (value) => {
    if (!value) return null;
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toLocaleString('en-IE', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  };

  const { addTemporaryNotification } = useNotifications();
  // 🚀 Unified React Query mutations for cancellation
  const cancelBookingUnified = useCancelBooking();
  const cancelReservationUnified = useCancelReservationRequest();

  // Debug: Log booking data from React Query
  useEffect(() => {
    devLog.log('UserDashboard: Received user bookings data:', {
      userBookingsCount: userBookings.length,
      address,
      userBookings: userBookings.slice(0, 3).map(booking => ({
        reservationKey: booking.reservationKey,
        labId: booking.labId,
        labName: booking.labDetails?.name,
        labDetails: booking.labDetails,
        status: booking.status
      }))
    });
  }, [userBookings.length, address]);
  
  // State for UI feedback only
  const [failedCancellations, setFailedCancellations] = useState(new Set());
  const [cancellationStates, setCancellationStates] = useState(new Map());
  const cancellingKeysRef = useRef(new Set());
  const bookingKeysSignature = userBookings
    .map((booking) => booking?.reservationKey)
    .filter(Boolean)
    .sort()
    .join('|');

  const setCancellationStage = (reservationKey, stage) => {
    if (!reservationKey) return;
    setCancellationStates((prev) => {
      const next = new Map(prev);
      if (!stage) {
        next.delete(reservationKey);
      } else {
        const label =
          stage === 'processing'
            ? 'Processing...'
            : 'Cancel Requested';
        next.set(reservationKey, {
          stage,
          isBusy: true,
          label,
        });
      }
      return next;
    });
  };

  useEffect(() => {
    const existingKeys = new Set(bookingKeysSignature ? bookingKeysSignature.split('|') : []);
    cancellingKeysRef.current.forEach((key) => {
      if (!existingKeys.has(key)) cancellingKeysRef.current.delete(key);
    });
    setCancellationStates((prev) => {
      const next = new Map();
      prev.forEach((value, key) => {
        if (existingKeys.has(key)) {
          next.set(key, value);
        }
      });
      if (next.size === prev.size && [...prev.keys()].every((key) => next.has(key))) {
        return prev;
      }
      return next;
    });
  }, [bookingKeysSignature]);

  const bookingInfo = useMemo(() => {
    return mapBookingsForCalendar(userBookings, {
      labName: (booking) => booking?.labDetails?.name || `Lab ${booking?.labId}`
    })
  }, [userBookings]);
  
  // Additional state variables
  const [userData, setUserData] = useState(null);
  const [isCreditAccountModalOpen, setIsCreditAccountModalOpen] = useState(false);
  const now = useCurrentTime({ intervalMs: 40000 });
  const { activeBookingForDashboard, nextBookingForDashboard, highlightedUpcomingBooking, lastBookingForDashboard } = useMemo(() => {
    if (!now || !Array.isArray(userBookings) || userBookings.length === 0) {
      return {
        activeBookingForDashboard: null,
        nextBookingForDashboard: null,
        highlightedUpcomingBooking: null,
      };
    }

    const nowUnix = Math.floor(now.getTime() / 1000);
    const parseUnix = (value) => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    };
    const parseStatus = (value) => Number.parseInt(value, 10);

    const hasActiveBooking = userBookings.some((booking) => {
      const status = parseStatus(booking?.status);
      const start = parseUnix(booking?.start);
      const end = parseUnix(booking?.end);
      if (start === null || end === null) return false;
      return (status === 1 || status === 2) && start <= nowUnix && nowUnix < end;
    });

    const activeBooking = hasActiveBooking
      ? userBookings.find((booking) => {
          const status = parseStatus(booking?.status);
          const start = parseUnix(booking?.start);
          const end = parseUnix(booking?.end);
          return start !== null && end !== null && (status === 1 || status === 2) && start <= nowUnix && nowUnix < end;
        }) || null
      : null;

    const nextUpcomingBooking = activeBooking
      ? null
      : userBookings
        .filter((booking) => {
          const status = parseStatus(booking?.status);
          const start = parseUnix(booking?.start);
          return start !== null && start > nowUnix && (status === 0 || status === 1);
        })
        .sort((a, b) => Number(a.start) - Number(b.start))[0] || null;

    const lastBooking = (!activeBooking && !nextUpcomingBooking)
      ? userBookings
        .filter((booking) => {
          const status = parseStatus(booking?.status);
          const end = parseUnix(booking?.end);
          if (status === 4) return true; // Cancelled
          if (status === 3) return true; // Collected
          if ((status === 1 || status === 2) && end !== null && end < nowUnix) return true; // Temporally completed
          if (status === 0 && end !== null && end < nowUnix) return true; // Expired pending
          return false;
        })
        .sort((a, b) => {
          const endA = parseUnix(a?.end) ?? parseUnix(a?.start) ?? 0;
          const endB = parseUnix(b?.end) ?? parseUnix(b?.start) ?? 0;
          return endB - endA; // Most recent first
        })[0] || null
      : null;

    return {
      activeBookingForDashboard: activeBooking,
      nextBookingForDashboard: nextUpcomingBooking,
      highlightedUpcomingBooking: nextUpcomingBooking,
      lastBookingForDashboard: lastBooking,
    };
  }, [userBookings, now]);
  
      
  const handleClearCancellationError = (reservationKey) => {
    setFailedCancellations(prev => {
      const newSet = new Set(prev);
      newSet.delete(reservationKey);
      return newSet;
    });
  };

  // 🚀 React Query booking cancellation handler
  const handleCancellation = async (booking) => {
    if (!booking || !booking.reservationKey) {
      devLog.error('Missing booking or reservation key:', booking);
      notifyUserDashboardMissingBookingSelection(addTemporaryNotification);
      return;
    }

    // Check if already canceled
    if (booking.status === "4" || booking.status === 4) {
      notifyUserDashboardAlreadyCanceled(addTemporaryNotification);
      return;
    }

    // Clear any previous cancellation error for this booking
    setFailedCancellations(prev => {
      const newSet = new Set(prev);
      newSet.delete(booking.reservationKey);
      return newSet;
    });
    if (cancellationStates.has(booking.reservationKey)) {
      return;
    }
    if (cancellingKeysRef.current.has(booking.reservationKey)) {
      return;
    }
    cancellingKeysRef.current.add(booking.reservationKey);

    const isPending = booking.status === 0 || booking.status === '0';
    setCancellationStage(booking.reservationKey, 'processing');
    notifyUserDashboardCancellationProcessing(
      addTemporaryNotification,
      booking.reservationKey,
      { isRequest: isPending }
    );

    let reachedTerminalState = false;
    const onCancellationStatus = ({ status, reason, error } = {}) => {
      if (!['executed', 'failed', 'rejected', 'error'].includes(status)) return;

      reachedTerminalState = true;
      cancellingKeysRef.current.delete(booking.reservationKey);
      setCancellationStage(booking.reservationKey, null);

      if (status === 'rejected') {
        notifyUserDashboardCancellationRejected(addTemporaryNotification);
      } else if (status === 'failed' || status === 'error') {
        devLog.error('Cancellation reached a terminal failure state:', reason || error);
        notifyUserDashboardCancellationFailed(addTemporaryNotification, booking.reservationKey);
      }
    };

    const mutationInput = {
      ...booking,
      onCancellationStatus,
    };
    
    try {
      // 🚀 Route by status: pending -> cancel reservation request; booked -> cancel booking
      if (isPending) {
        // Fire transaction but do NOT remove from UI yet; wait for chain event
        await cancelReservationUnified.mutateAsync(mutationInput);
      } else {
        // Fire transaction but do NOT remove from UI yet; wait for chain event
        await cancelBookingUnified.mutateAsync(mutationInput);
      }

      if (reachedTerminalState) return;

      setCancellationStage(booking.reservationKey, 'submitted');
      notifyUserDashboardCancellationSubmitted(
        addTemporaryNotification,
        booking.reservationKey,
        { isRequest: isPending }
      );

    } catch (error) {
      devLog.error('Cancellation failed:', error);
      cancellingKeysRef.current.delete(booking.reservationKey);
      setCancellationStage(booking.reservationKey, null);
      
      // Add to failed cancellations for visual feedback
      setFailedCancellations(prev => new Set([...prev, booking.reservationKey]));
      
      // Auto-clear failed state after 5 seconds
      setTimeout(() => {
        setFailedCancellations(prev => {
          const newSet = new Set(prev);
          newSet.delete(booking.reservationKey);
          return newSet;
        });
      }, 5000);
      
      if (error.code === 4001 || error.code === 'ACTION_REJECTED') {
        notifyUserDashboardCancellationRejected(addTemporaryNotification);
      } else if (
        error?.code === 'INTENT_AUTH_CANCELLED' ||
        error?.name === 'NotAllowedError'
      ) {
        notifyUserDashboardCancellationRejected(addTemporaryNotification);
      } else {
        notifyUserDashboardCancellationFailed(addTemporaryNotification, booking?.reservationKey);
      }
    }
  };

  // 🚀 All transaction handling is now done through React Query mutations
  // Additional utility functions

  // 🚀 React Query handles all transaction management automatically
  // No manual transaction state or confirmation handling needed

  // Calendar
  const today = new Date();
  const [date, setDate] = useState(new Date());

  // Simulate user data fetching
  useEffect(() => {
    if (!isLoggedIn || userBookings.length === 0) {
      setUserData(null);
      return;
    }

    const puc = user?.puc || user?.schacPersonalUniqueCode || address;
    const affiliation = user?.affiliation || 'Unknown';
    setUserData({
      puc,
      affiliation: affiliation,
      // Remove labs dependency - user data doesn't need full labs list
    });
  }, [
    isLoggedIn,
    userBookings.length,
    address,
    user?.puc,
    user?.schacPersonalUniqueCode,
    user?.affiliation,
  ]);

  if (isInstitutionUnregistered) {
    return (
      <AccessControl message="Please log in to view your dashboard.">
        <Container padding="sm">
          <DashboardHeader title="User Dashboard" />
          <section className="mx-auto max-w-2xl rounded-xl border border-white/15 bg-white/5 p-6 text-center text-white">
            <h2 className="text-xl font-semibold">Your institution is not registered yet</h2>
            <p className="mt-3 text-white/80">
              Institutional bookings will appear here after your university
              registers with DecentraLabs. You can still explore our catalogue.
            </p>
            <Link
              href="/"
              className="mt-5 inline-flex rounded-lg bg-brand px-4 py-2 font-semibold text-white hover:bg-hover-dark"
            >
              Browse available labs
            </Link>
          </section>
        </Container>
      </AccessControl>
    );
  }

  if (!now || (!userData && bookingsLoading)) {
    return (
      <AccessControl message="Please log in to view and make reservations.">
        <Container padding="sm">
          <Stack spacing="lg">
            <DashboardSectionSkeleton />
            <div className="flex md:flex-row flex-col gap-4">
              <div className="md:w-1/2">
                <DashboardSectionSkeleton />
              </div>
              <div className="md:w-1/2">
                <DashboardSectionSkeleton />
              </div>
            </div>
          </Stack>
        </Container>
      </AccessControl>
    );
  }

  if (bookingsLoading) {
    return (
      <AccessControl message="Please log in to view your dashboard.">
        <Container padding="sm">
          <Stack spacing="lg">
            <DashboardSectionSkeleton />
            <div className="flex md:flex-row flex-col gap-4">
              <div className="md:w-1/2">
                <DashboardSectionSkeleton />
              </div>
            <div className="md:w-1/2">
              <DashboardSectionSkeleton />
            </div>
          </div>
          </Stack>
        </Container>
      </AccessControl>
    );
  }

  // ❌ Error handling for React Query
  if (bookingsError) {
    devLog.error('Dashboard booking error:', bookingsErrorDetails);
    
    return (
      <AccessControl message="Please log in to view and make reservations.">
        <Container padding="sm">
          <div className="bg-red-50 border border-red-200 rounded-lg p-6 max-w-md mx-auto">
            <h2 className="text-red-800 text-xl font-semibold mb-2">Error Loading Dashboard</h2>
            <p className="text-red-600 mb-4">
              {bookingsErrorDetails?.message || 'Failed to load booking data'}
            </p>
            <button 
              onClick={() => window.location.reload()}
              className="bg-red-600 text-white px-4 py-2 rounded hover:bg-red-700 transition-colors"
            >
              Retry
            </button>
          </div>
        </Container>
      </AccessControl>
    );
  }

  return (
    <AccessControl message="Please log in to view and make reservations.">
      <Container padding="sm">
        <DashboardHeader title="User Dashboard" />

        <div>
          {isSSO && institutionRegistrationStatus === 'registered' && (
            <section className="mb-6 flex flex-col gap-4 rounded-xl border border-white/15 bg-white/5 p-5 text-white sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="flex items-center gap-2 text-lg font-semibold">
                  <KeyRound className="size-5" aria-hidden="true" />
                  Passkeys
                </h2>
                <p className="mt-1 max-w-2xl text-sm text-white/75">
                  Add another passkey for this device. Windows Hello can use your
                  PIN or biometrics; Windows keeps the PIN on this device.
                </p>
              </div>
              <button
                type="button"
                onClick={openPasskeyRegistration}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-brand px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-hover-dark"
              >
                <KeyRound className="size-4" aria-hidden="true" />
                Add passkey
              </button>
            </section>
          )}

          <div className="bg-white shadow-md rounded-lg p-6 mb-6 w-1/6 h-1/3 
            hidden">
            <h2 className="text-2xl font-semibold mb-4 text-gray-800 text-center">
              Profile
            </h2>
            <p className="text-gray-700">
              <strong>Name:</strong>{userData?.name || 'N/A'}
            </p>
            <p className="text-gray-700 wrap-break-word">
              <strong>Email:</strong> {userData?.email || 'N/A'}
            </p>
          </div>

          <div className='flex-1'>
            {hasPartialBookingFailures && (
              <div role="alert" className="mb-4 rounded-lg border border-amber-400/50 bg-amber-400/10 p-4 text-sm text-amber-100">
                <p className="font-semibold">Bookings list is incomplete.</p>
                <p className="mt-1 opacity-80">Some reservations or lab details could not be loaded.</p>
                {formatLastSuccessfulUpdate(bookingErrorInfo.lastSuccessfulAt) && (
                  <p className="mt-1 opacity-80">
                    Last successful update: {formatLastSuccessfulUpdate(bookingErrorInfo.lastSuccessfulAt)}
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => refetchBookings?.()}
                  className="mt-2 underline"
                >
                  Retry bookings
                </button>
              </div>
            )}
            
            <div className='flex xl:flex-row flex-col gap-4 mb-6'>
              {/* Active booking section - uses optimized hook */}
              <div className="xl:w-2/3 w-full">
                <ActiveBookingSection 
                  activeBooking={activeBookingForDashboard}
                  nextBooking={nextBookingForDashboard}
                  lastBooking={lastBookingForDashboard}
                  institutionName={institutionName}
                  onBookingAction={handleCancellation}
                  cancellationStates={cancellationStates}
                />
              </div>
              
              {/* Right sidebar: Calendar and Summary */}
              <div className="xl:w-1/3 w-full flex flex-col gap-4">
                {/* Calendar section */}
                <div className="w-full">
                  <div className="text-white mb-1 justify-center">
                    <h3 className="text-base font-semibold mb-3 text-center">Calendar</h3>
                    <div className="flex flex-row justify-center">
                      <CalendarWithBookings
                        selectedDate={date}
                        onDateChange={(newDate) => setDate(newDate)}
                        bookingInfo={bookingInfo}
                        minDate={today}
                        displayMode="user-dashboard"
                      />
                    </div>
                  </div>
                </div>

                {/* Booking summary section - uses optimized hook */}
                <div className="w-full">
                  <BookingSummarySection 
                    options={{
                      enabled: canFetchBookings,
                      staleTime: 10 * 60 * 1000, // 10 minutes - summary is less dynamic
                    }}
                  />
                </div>

              </div>
            </div>
            {/* Bottom panel: bookings lists */}
            <div className="flex xl:flex-row flex-col gap-4 mt-6">
              {/* Upcoming bookings list */}
              <BookingsList
                bookings={userBookings}
                currentTime={now}
                isLoading={false}
                type="upcoming"
                onCancel={handleCancellation}
                institutionName={institutionName}
                onClearError={handleClearCancellationError}
                failedCancellations={failedCancellations}
                cancellationStates={cancellationStates}
                excludeReservationKey={
                  activeBookingForDashboard?.reservationKey ||
                  highlightedUpcomingBooking?.reservationKey ||
                  null
                }
                excludeBooking={activeBookingForDashboard || highlightedUpcomingBooking}
              />
              
              {/* Vertical divider */}
              <div className="xl:mt-1 xl:mx-3 xl:w-px xl:self-stretch bg-linear-to-tr 
                from-transparent via-neutral-800 to-transparent opacity-90 
                dark:via-neutral-200 border-l border-neutral-800 
                dark:border-neutral-200 border-dashed"
                style={{ borderWidth: '4px', borderLeftStyle: 'dashed' }} />

              {/* Past bookings list */}
              <BookingsList
                bookings={userBookings}
                currentTime={now}
                isLoading={false}
                type="past"
              />
            </div>

            {/* Institutional credit-account balance and period are available to SSO users;
                provider-only details are filtered inside the panel. */}
            {isSSO && (
              <div className="mt-6 flex justify-center">
                <button
                  type="button"
                  onClick={() => setIsCreditAccountModalOpen(true)}
                  className="rounded-lg border border-slate-500 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:border-slate-300 hover:bg-slate-800"
                >
                  💳 View service credit account
                </button>
              </div>
            )}

            {isSSO && (
              <Modal
                isOpen={isCreditAccountModalOpen}
                onClose={() => setIsCreditAccountModalOpen(false)}
                title={(
                  <span className="flex items-center gap-2">
                    <CreditCard className="size-5" aria-hidden="true" />
                    <span>Service Credit Account</span>
                  </span>
                )}
                size="xl"
                theme="dark"
              >
                <CreditAccountPanel showProviderDetails={canViewProviderCreditDetails} />
              </Modal>
            )}
          </div>
        </div>
      </Container>
    </AccessControl>
  );
}
