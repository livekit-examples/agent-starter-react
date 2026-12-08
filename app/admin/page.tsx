import { notFound } from 'next/navigation';
import { AdminSession } from '@/components/app/admin-session';
import { AppHeader } from '@/components/app/app-header';

export const dynamic = 'force-dynamic';

export default function AdminPage() {
  if (
    (process.env.AGENT_NAME ?? 'vision-agent') !== 'vision-agent' ||
    !process.env.VISION_ADMIN_LINK_SHA256
  ) {
    notFound();
  }
  return (
    <>
      <AppHeader visionEnabled />
      <AdminSession deployment={process.env.AGENT_DEPLOYMENT} />
    </>
  );
}
