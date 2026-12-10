import { redirect } from 'next/navigation';
import { WellnessDashboard } from '@/components/wellness/wellness-dashboard';
import { getIdentityContext } from '@/lib/server-api';

export const dynamic = 'force-dynamic';

// Reminders, activity and the bracelet's details: one tap away from her simple health page.
export default async function WellnessMorePage() {
  const context = await getIdentityContext();
  if (!context?.personas.includes('ARTISAN')) redirect(context?.landingPath ?? '/dashboard');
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
