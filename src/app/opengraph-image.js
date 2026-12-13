import {
  createSocialImage,
  socialImageAlt,
  socialImageContentType,
  socialImageSize,
} from '@/utils/seo/socialImage'

export const alt = socialImageAlt
export const size = socialImageSize
export const contentType = socialImageContentType

export default function OpenGraphImage() {
  return createSocialImage()
}
