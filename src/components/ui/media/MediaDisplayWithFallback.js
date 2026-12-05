"use client";
import React, { useState, useEffect } from 'react'
import PropTypes from 'prop-types'
import Image from 'next/image'
import { XCircle } from 'lucide-react'
import devLog from '@/utils/dev/logger'
import { resolveLabImageUrl, resolveStoredAssetUrl } from '@/utils/media/resolveMediaUrl'

const isExternalUrl = (path) => (
  typeof path === 'string' && (path.startsWith('http://') || path.startsWith('https://'))
)

const isAllowedExternalDocumentUrl = (path) => {
  if (typeof path !== 'string' || !path.startsWith('https://')) return false
  try {
    const parsedUrl = new URL(path)
    const configuredOrigins = String(process.env.NEXT_PUBLIC_ALLOWED_DOCUMENT_ORIGINS || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
    if (configuredOrigins.includes(parsedUrl.origin)) return true

    // Provider uploads are returned as public Vercel Blob URLs. They are
    // trusted only when they match the configured Blob origin and managed
    // storage path; arbitrary external documents remain blocked.
    const configuredBlobBase = String(process.env.NEXT_PUBLIC_VERCEL_BLOB_BASE_URL || '').trim()
    if (!configuredBlobBase || !parsedUrl.pathname.startsWith('/data/')) return false

    return new URL(configuredBlobBase).origin === parsedUrl.origin
  } catch {
    return false
  }
}

const isSameOriginPath = (path) => (
  typeof path === 'string' && path.startsWith('/') && !path.startsWith('//')
)

const isGatewayLabContentImage = (path) => (
  typeof path === 'string' && path.includes('/lab-content/')
)

const isMetadataImageProxyPath = (path) => (
  typeof path === 'string' && path.startsWith('/api/metadata/image?')
)

const isMetadataPdfProxyPath = (path) => {
  if (typeof path !== 'string') return false

  try {
    const proxyUrl = new URL(path, 'https://marketplace.invalid')
    if (proxyUrl.pathname !== '/api/metadata/document') return false

    const documentUrl = proxyUrl.searchParams.get('uri')
    return Boolean(documentUrl && /\.pdf$/i.test(new URL(documentUrl).pathname))
  } catch {
    return false
  }
}

const LAB_PLACEHOLDER_PATH = '/labs/lab_placeholder.png'

/**
 * Universal media display component with fallback handling
 * Supports images, documents, and links with automatic error recovery
 * @param {Object} props
 * @param {string} props.mediaPath - Path or URL to media file
 * @param {string} props.mediaType - Type of media: 'image', 'doc', or 'link'
 * @param {string} props.alt - Alternative text for images
 * @param {boolean} props.fill - Whether image should fill container
 * @param {string} props.className - CSS classes to apply
 * @param {Object} props.style - Inline styles
 * @param {string} props.sizes - Image sizes attribute
 * @param {string|number} props.height - Media height
 * @param {string|number} props.width - Media width
 * @param {string} props.title - Title attribute for links
 * @param {boolean} props.priority - Whether image should be loaded with priority (no lazy loading)
 * @returns {JSX.Element} Media element with fallback handling
 */
export default function MediaDisplayWithFallback({ 
  mediaPath, 
  mediaType, // 'image', 'doc' or 'link'
  alt = '', 
  fill = false, 
  className = '', 
  style = {}, 
  sizes,
  height,
  width,
  title = '',
  priority = false,
  labId = null
}) {
  
  // State to control if we should try Vercel Blob URL (false initially) or if it failed (true) for IMAGES
  const [hasVercelBlobFailed, setHasVercelBlobFailed] = useState(false);
  // State to control if local fallback for IMAGES has also failed
  const [hasLocalFallbackFailed, setHasLocalFallbackFailed] = useState(false);
  // External metadata images are tried through the same-origin proxy first,
  // then directly, and finally through the shared placeholder.
  const [hasMetadataProxyFailed, setHasMetadataProxyFailed] = useState(false);
  const [hasExternalImageFailed, setHasExternalImageFailed] = useState(false);
  
  const isVercel = !!process.env.NEXT_PUBLIC_VERCEL_BLOB_BASE_URL;

  // --- States for Document (iframe) handling ---
  const [currentDocSrc, setCurrentDocSrc] = useState(''); // The final URL for the iframe src
  const [isLoadingDoc, setIsLoadingDoc] = useState(true); // True when fetching/determining doc URL
  const [hasDocError, setHasDocError] = useState(false); // True if all doc fallbacks failed
  const [isDownloadOnly, setIsDownloadOnly] = useState(false);
  // 0: Initial/External check, 1: Vercel Blob attempt, 2: Local attempt, 3: All failed
  const [docAttemptPhase, setDocAttemptPhase] = useState(0); 

  // --- Internal utility function ---
  const getSourceUrl = (path, attemptBlob, isVercelEnv) => {
    // Clean path by removing leading slash if present, for consistent concatenation
    const cleanedPath = typeof path === 'string' ? path.replace(/^\//, '') : '';

    // Keep API proxies same-origin, while resolving stored relative assets to
    // their Blob URL on production deployments.
    if (isSameOriginPath(path)) return resolveStoredAssetUrl(path)

    // 1. If it's already an external URL (http/https), return it directly.
    if (typeof path === 'string' && (path.startsWith('http://') || path.startsWith('https://'))) {
      return path;
    }

    // 2. Otherwise, apply Blob/local logic
    if (isVercelEnv && attemptBlob) {
      // Construct Vercel Blob URL
      return `${process.env.NEXT_PUBLIC_VERCEL_BLOB_BASE_URL}/data/${cleanedPath}`;
    } 
    // 3. If not attempting Blob or it fails, attempt local path
    else {
      // Construct local public path
      return `/${cleanedPath}`;
    }
  };

  // Reset states when `mediaPath` or `mediaType` changes
  useEffect(() => {
    // Reset states for Image fallback logic
    setHasVercelBlobFailed(false); 
    setHasLocalFallbackFailed(false); 
    setHasMetadataProxyFailed(false);
    setHasExternalImageFailed(false);

    // Reset states for Document fallback logic
    setCurrentDocSrc('');
    setIsLoadingDoc(true);
    setHasDocError(false);
    setIsDownloadOnly(false);
    setDocAttemptPhase(0); // Always start from the first attempt phase
  }, [mediaPath, mediaType]);

  // --- Effect for Document (iframe) URL determination and Fetch Fallback ---
  useEffect(() => {
    // This effect runs for both 'doc' (iframe) and 'link' (a) types
    if (mediaType !== 'doc' && mediaType !== 'link') return;

    setIsLoadingDoc(true); // Indicate that we are trying to load
    setHasDocError(false); // Clear previous errors

    const abortController = new AbortController();
    const signal = abortController.signal;

    const executeDocAttempt = async () => {
      let urlToAttempt;
      let currentAttemptType;

      // --- Determine URL based on phase and type ---
      if (docAttemptPhase === 0) { // Phase 0: External URL check
        if (isExternalUrl(mediaPath)) {
          if (!isAllowedExternalDocumentUrl(mediaPath)) {
             setHasDocError(true);
             setIsLoadingDoc(false);
             return;
          }
          urlToAttempt = mediaPath;
          // Since we can't fetch external URLs reliably, we'll set it directly for iframe
          setCurrentDocSrc(urlToAttempt);
          setIsLoadingDoc(false);
          return;
        } else {
          // If phase 0 was for external but mediaPath is not external, move to next phase
          setDocAttemptPhase(1); // Move to Phase 1 (Vercel Blob)
          return;
        }
      } else if (docAttemptPhase === 1) { // Phase 1: Vercel Blob attempt
        if (!isVercel) {
          // Blob storage is unavailable outside Vercel; continue with local storage.
          setDocAttemptPhase(2); // Move to Phase 2 (Local)
          return;
        }
        urlToAttempt = getSourceUrl(mediaPath, true, isVercel);
        currentAttemptType = 'Vercel Blob';
      } else if (docAttemptPhase === 2) { // Phase 2: Local attempt
        urlToAttempt = getSourceUrl(mediaPath, false, isVercel);
        currentAttemptType = 'Local';
      } else { // Phase 3 or higher: All attempts failed
        setHasDocError(true);
        setIsLoadingDoc(false);
        return;
      }

      // If no valid URL to attempt after determining phase, set error
      if (!urlToAttempt) {
        setHasDocError(true);
        setIsLoadingDoc(false);
        return;
      }

      // The metadata proxy validates and scans PDFs before returning them inline.
      // Loading it directly avoids fetching the same PDF again in the iframe.
      if (isMetadataPdfProxyPath(urlToAttempt)) {
        setCurrentDocSrc(urlToAttempt);
        setIsLoadingDoc(false);
        setHasDocError(false);
        return;
      }

      // Proceed with fetch for Vercel Blob and Local URLs
      try {
        const response = await fetch(urlToAttempt, { signal });

        if (!response.ok) {
          throw new Error(`HTTP error! Status: ${response.status} for ${urlToAttempt}`);
        }

        const contentType = response.headers.get('Content-Type');
        const contentDisposition = response.headers.get('Content-Disposition') || '';
        if (/\battachment\b/i.test(contentDisposition)) {
          setCurrentDocSrc(urlToAttempt);
          setIsDownloadOnly(true);
          setIsLoadingDoc(false);
          setHasDocError(false);
          return;
        }
        if (!contentType || !contentType.includes('application/pdf')) {
          throw new Error(`Expected Content-Type 'application/pdf', but received '${contentType || 'none'}' 
            for ${urlToAttempt}`);
        }

        // If success
        setCurrentDocSrc(urlToAttempt); // Set the URL for the iframe
        setIsLoadingDoc(false); // Done loading
        setHasDocError(false); // No error
      } catch (error) {
        if (error.name === 'AbortError') {
          return;
        }
        devLog.warn(`Fetch failed for doc from ${currentAttemptType}: ${urlToAttempt}. Error: ${error.message}`);
        
        // Move to the next attempt phase
        setDocAttemptPhase(prevPhase => prevPhase + 1);
      }
    };

    executeDocAttempt();

    return () => {
      // Only abort if the component is actually unmounting or the signal is still valid
      if (!signal.aborted) {
        abortController.abort('Component cleanup');
      }
    };

  }, [mediaPath, mediaType, isVercel, docAttemptPhase]);

  // --- Render Logic for Images ---
  if (mediaType === 'image') {
    function getImageSrc({ isVercel, hasVercelBlobFailed, hasLocalFallbackFailed, mediaPath }) {
      // The placeholder is a static Marketplace asset, not a provider upload.
      // Keep it local so missing lab images never flash a failed Blob URL first.
      if (mediaPath === LAB_PLACEHOLDER_PATH) return LAB_PLACEHOLDER_PATH;

      if (isExternalUrl(mediaPath)) {
        const proxiedUrl = resolveLabImageUrl(mediaPath, labId);
        if (isMetadataImageProxyPath(proxiedUrl) && !hasMetadataProxyFailed) {
          return proxiedUrl;
        }
        if (!hasExternalImageFailed) {
          return mediaPath;
        }
        return '/labs/lab_placeholder.png';
      }

      const cleanedMediaPath = typeof mediaPath === 'string' ? mediaPath.replace(/^\//, '').trim() : '';
      const blobUrl = `${process.env.NEXT_PUBLIC_VERCEL_BLOB_BASE_URL}/data/${cleanedMediaPath}`;
      const localUrl = `${mediaPath.trim()}`;
      if (isVercel && !hasVercelBlobFailed) {
        return blobUrl;
      } else if (!isVercel && !hasLocalFallbackFailed) {
        return localUrl;
      } else if (hasLocalFallbackFailed) {
        return blobUrl;
      }else if (isVercel && hasVercelBlobFailed) {
        return localUrl;
      }
    }

    const handleImageError = () => {
      if (isExternalUrl(mediaPath)) {
        const proxiedUrl = resolveLabImageUrl(mediaPath, labId);
        if (isMetadataImageProxyPath(proxiedUrl) && !hasMetadataProxyFailed) {
          setHasMetadataProxyFailed(true);
        } else {
          setHasExternalImageFailed(true);
        }
        return;
      }

      if (isVercel && !hasVercelBlobFailed) {
        setHasVercelBlobFailed(true);
      } else if (!isVercel && !hasLocalFallbackFailed) {
        setHasLocalFallbackFailed(true);
      }
    };

    const currentSrc = getImageSrc({ isVercel, hasVercelBlobFailed, hasLocalFallbackFailed, mediaPath });
    const nativeImageStyle = fill
      ? {
          ...style,
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%'
        }
      : style;
    const nativeImageProps = {
      src: currentSrc,
      alt,
      className,
      style: nativeImageStyle,
      loading: priority ? 'eager' : 'lazy',
      fetchPriority: priority ? 'high' : undefined,
      onError: handleImageError
    };

    if (!fill && width) nativeImageProps.width = width;
    if (!fill && height) nativeImageProps.height = height;

    if (isMetadataImageProxyPath(currentSrc) || isGatewayLabContentImage(currentSrc)) {
      return <img data-testid="native-media-image" {...nativeImageProps} />;
    }

    return (
      <Image
        src={currentSrc}
        alt={alt} 
        fill={fill} 
        className={className} 
        style={style} 
        sizes={sizes}
        priority={priority} // Add priority support for eager loading
        onError={handleImageError}
      />
    );
  } 
  // --- Render Logic for Documents (iframe and link) ---
  else if (mediaType === 'doc' || mediaType === 'link') {
    // Get filename for display in link or error messages
    const filename = typeof mediaPath === 'string' ? mediaPath.split('/').pop() : 'Document';

    if (isLoadingDoc) {
      return (
        <div className="flex items-center justify-center bg-gray-200 text-gray-700 rounded-lg" 
        style={{ height: height, width: width }}>
          Loading document...
        </div>
      );
    }

    if (hasDocError) {
      return (
        <div className="flex flex-col items-center justify-center bg-error-bg text-error-text rounded-lg p-4 
        text-center" style={{ height: height, width: width }}>
          <XCircle className="size-8 mb-2" />
          <p>Document could not be loaded.</p>
          <p className="text-sm">Please check the URL or try again.</p>
        </div>
      );
    }

    // Only render the iframe or link once a valid currentDocSrc has been determined and no error
    if (currentDocSrc) {
      if (mediaType === 'doc') {
        if (isDownloadOnly) {
          return (
            <div className="flex items-center justify-center rounded-lg bg-gray-100 p-4 text-center" style={{ height: height, width: width }}>
              <a
                href={currentDocSrc}
                download
                className="text-blue-600 underline hover:text-blue-800"
              >
                Download document
              </a>
            </div>
          );
        }
        return (
          <iframe 
            src={currentDocSrc} // Use the URL determined by the fetch logic
            title={title} 
            className={className}
            // iframe width/height attributes only accept pixel numbers; use CSS for values like "100%".
            style={{
              display: 'block',
              width: width ?? '100%',
              height: height ?? '100%',
              ...style
            }}
            referrerPolicy="no-referrer"
            allow=""
            onError={() => {
              setHasDocError(true);
              setIsLoadingDoc(false);
            }}
          ></iframe>
        );
      } else if (mediaType === 'link') {
        return (
          <a
            href={currentDocSrc}
            target="_blank" // Open in new tab
            rel="noopener noreferrer"
            className={`text-blue-500 hover:underline flex items-center justify-center ${className}`}
            style={{ height: height, width: width, ...style }}
            title={title || filename}
          >
            {filename}
          </a>
        );
      }
    }
  }

  // If mediaType is not recognized or no valid src found
  return null;
}

MediaDisplayWithFallback.propTypes = {
  mediaPath: PropTypes.string.isRequired,
  mediaType: PropTypes.oneOf(['image', 'doc', 'link']).isRequired,
  alt: PropTypes.string,
  fill: PropTypes.bool,
  className: PropTypes.string,
  style: PropTypes.object,
  sizes: PropTypes.string,
  height: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  width: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  title: PropTypes.string,
  priority: PropTypes.bool,
  labId: PropTypes.oneOfType([PropTypes.string, PropTypes.number])
}
