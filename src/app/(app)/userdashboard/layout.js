import PropTypes from 'prop-types'
import UnregisteredInstitutionNotice from '@/components/dashboard/user/UnregisteredInstitutionNotice'
import { createPrivatePageMetadata } from '@/constants/seoMetadata'

export const metadata = createPrivatePageMetadata('User dashboard')

export default function UserDashboardLayout({ children }) {
  return (
    <>
      <UnregisteredInstitutionNotice />
      {children}
    </>
  )
}

UserDashboardLayout.propTypes = {
  children: PropTypes.node.isRequired,
}
