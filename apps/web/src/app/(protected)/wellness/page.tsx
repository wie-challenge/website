import { redirect } from 'next/navigation';
import { WellnessDashboard } from '@/components/wellness/wellness-dashboard';
import { getMe } from '@/lib/server-api';

export const dynamic = 'force-dynamic';

export default async function WellnessPage() {
  const me = await getMe();
  if (!me) {
    redirect('/auth/login');
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Tunis',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  const initialDate = `${part('year')}-${part('month')}-${part('day')}`;
  return <WellnessDashboard initialDate={initialDate} />;
}
