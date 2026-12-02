import { NextResponse } from 'next/server';
import { CampaignSlugSchema } from '@oci/shared-types';
import { fetchAsUser } from '../../../../../lib/api-action';

/**
 * `/annotation/campaigns/:slug/task.jsonld`: the campaign's machine-readable
 * definition (#822) under the web origin, so the link on the campaign page
 * works with the session cookie while the token stays on the server
 * (ADR-0027). The API applies the campaign's read rule; this passes the
 * document through.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const parsedSlug = CampaignSlugSchema.safeParse(slug);
  if (!parsedSlug.success) {
    return NextResponse.json({ message: 'unknown campaign' }, { status: 404 });
  }
  const base = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (!base) {
    return NextResponse.json({ message: 'NEXT_PUBLIC_API_BASE_URL not set' }, { status: 500 });
  }
  const upstream = await fetchAsUser(
    `${base}/v2/annotation/campaigns/${encodeURIComponent(parsedSlug.data)}/task.jsonld`,
    { cache: 'no-store' },
    { returnTo: `/annotation/campaigns/${parsedSlug.data}` },
  );
  return new NextResponse(await upstream.text(), {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') ?? 'application/ld+json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
