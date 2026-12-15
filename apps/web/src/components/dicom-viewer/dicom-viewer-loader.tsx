'use client';

import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import type { DicomViewerProps } from './dicom-viewer';
import { VIEWPORT_HEIGHT } from './viewer-logic';

/**
 * The DICOM viewer, fetched when it is first shown.
 *
 * The rendering library and its decoders are about 0.9 MB of script,
 * and they need a browser (canvas, workers, WebAssembly). Loading them
 * on demand keeps them off every page that does not open a series, and
 * out of server rendering altogether.
 */
function LoadingViewer({ fill = false }: { fill?: boolean }) {
  const t = useTranslations('DicomViewer');
  return (
    <p
      role="status"
      className={`flex ${VIEWPORT_HEIGHT} items-center justify-center rounded-md bg-black text-sm text-white ${fill ? 'lg:h-full lg:min-h-0' : ''}`}
    >
      {t('loadingViewer')}
    </p>
  );
}

const LazyDicomViewer = dynamic(() => import('./dicom-viewer').then((m) => m.DicomViewer), {
  ssr: false,
  loading: () => <LoadingViewer />,
});

/** The same placeholder, filling its container: for the reading screen (#916). */
const LazyFillingDicomViewer = dynamic(() => import('./dicom-viewer').then((m) => m.DicomViewer), {
  ssr: false,
  loading: () => <LoadingViewer fill />,
});

export function DicomViewerLoader(props: DicomViewerProps) {
  return props.fill ? <LazyFillingDicomViewer {...props} /> : <LazyDicomViewer {...props} />;
}
