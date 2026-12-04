import { redirect } from 'next/navigation';
import { WellnessDashboard } from '@/components/wellness/wellness-dashboard';
import { getMe } from '@/lib/server-api';

export const dynamic = 'force-dynamic';

export default async function WellnessPage() {
  const me = await getMe();
  if (!me) {
    redirect('/auth/login');
  }
  return <WellnessDashboard />;
}
