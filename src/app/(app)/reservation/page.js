import LabReservation from '@/components/reservation/LabReservation'
import { createPrivatePageMetadata } from '@/constants/seoMetadata'

export const metadata = createPrivatePageMetadata('Laboratory reservation')

export default function LabReservationWrapper() {
  return <LabReservation />
}
