import PropTypes from 'prop-types'
import UserAreaBoundary from '@/components/auth/UserAreaBoundary'
import UnregisteredInstitutionNotice from '@/components/dashboard/user/UnregisteredInstitutionNotice'
import { createPrivatePageMetadata } from '@/constants/seoMetadata'

export const metadata = createPrivatePageMetadata('User dashboard')

export default function UserDashboardLayout({ children }) {
  return (
    <UserAreaBoundary area="dashboard">
      <UnregisteredInstitutionNotice />
      {children}
    </UserAreaBoundary>
  )
}

UserDashboardLayout.propTypes = {
  children: PropTypes.node.isRequired,
}
