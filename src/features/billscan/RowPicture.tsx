/** The line as it looks on the paper, cut out of the page. */
import { useEffect, useRef, useState } from 'react';
import type { BillPage } from '../../db/types';
import { useI18n } from '../../i18n/i18n';
import type { Box } from '../../lib/billTable';

const HEIGHT = 56;

/** One address per page, shared by all its lines, so the phone opens each picture once. */
export function usePageUrls(pages: BillPage[]): Map<string, string> {
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    const m = new Map(pages.map((p) => [p.id, URL.createObjectURL(p.clean)]));
    setUrls(m);
    return () => m.forEach((u) => URL.revokeObjectURL(u));
  }, [pages]);
  return urls;
}

/** The whole line in two halves under each other, so the numbers are seen without sliding. A tap enlarges it. */
export function RowPicture({ page, url, box }: { page: BillPage; url: string; box: Box }) {
  const { t } = useI18n();
  const [large, setLarge] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  const band = Math.max(8, box.h) * 2, scale = Math.min(1.5, HEIGHT / band);
  useEffect(() => { if (large && strip.current) strip.current.scrollLeft = Math.max(0, box.x0 * scale - 8); }, [large]);
  /** A window on the page, in pixels of the page. The slope is taken out around its middle, so the line is straight. */
  const cut = (x: number, width: number, y: number, slope: number, size?: { width: number; height: number }) => {
    const mid = x + width / 2;
    return (
      <svg viewBox={`${x} ${y - band / 2} ${width} ${band}`} className={size ? 'block' : 'block w-full'} {...size} aria-hidden="true">
        <image href={url} width={page.w} height={page.h} transform={`translate(${mid} ${y}) skewY(${(-Math.atan(slope) * 180) / Math.PI}) translate(${-mid} ${-y})`} />
      </svg>
    );
  };
  const frame = 'block w-full rounded-lg bg-white ring-1 ring-black/15';
  const [a, b] = box.halves as [Box['halves'][0], Box['halves'][0]];
  if (!large) {
    return (
      <button type="button" aria-label={t('bs.r.rowPicture')} onClick={() => setLarge(true)} className={`${frame} min-h-11 overflow-hidden`}>
        {cut(a.x, box.half, a.y, a.slope)}
        <span className="block border-t border-black/10" />
        {cut(b.x, box.half, b.y, b.slope)}
      </button>
    );
  }
  const slope = (b.y - a.y) / Math.max(1, b.x - a.x), y = a.y + (page.w / 2 - a.x - box.half / 2) * slope;
  return (
    <div ref={strip} tabIndex={0} role="group" aria-label={t('bs.r.rowPicture')} className={`${frame} overflow-x-auto`}>
      {cut(0, page.w, y, slope, { width: page.w * scale, height: band * scale })}
    </div>
  );
}
