import { applicationNeedsAttention, daysSinceSubmitted, daysUntilFollowUp, followUpLabel } from './applications';
import type { JobApplication } from './types';
import { countLabel } from './view';

export type HomeJob = Pick<
  JobApplication,
  'id' | 'job_title' | 'company_name' | 'application_date' | 'status' | 'follow_up_date' | 'tailored_cv_id'
>;
type Progress = {
  jobs: HomeJob[];
  hasCv: boolean;
  latestPack?: { id: number; title: string };
  careerFacts: number;
};

/** Keep open reminders ordered by urgency, including quiet applications with no explicit date. */
export function reminderQueue(jobs: HomeJob[], today: Date) {
  return jobs
    .filter((job) => !['rejected', 'accepted', 'withdrawn'].includes(job.status))
    .map((job) => ({
      job,
      days:
        daysUntilFollowUp(job.follow_up_date, today) ??
        (job.status === 'applied' && job.application_date
          ? 14 - Number(daysSinceSubmitted(job.application_date, today))
          : Infinity),
    }))
    .filter((row) => Number.isFinite(row.days))
    .sort((a, b) => a.days - b.days);
}

/** Label an explicit reminder or explain why an unacknowledged application is due. */
export function reminderText(job: HomeJob, today: Date): string {
  return (
    followUpLabel(job.follow_up_date, today) ||
    `Applied ${daysSinceSubmitted(job.application_date, today)} days ago`
  );
}

/** Continue the user's real work, prioritising due follow-ups over preparing a new application. */
export function nextAction({ jobs, hasCv, latestPack, careerFacts }: Progress, today: Date) {
  const due = reminderQueue(jobs, today).filter(({ job }) => applicationNeedsAttention(job, today));
  if (due.length) {
    const first = due[0].job;
    return {
      title: `${countLabel(due.length, 'follow-up')} due`,
      copy: `${first.company_name} · ${reminderText(first, today)}`,
      href: due.length === 1 ? `/applications/${first.id}` : '/applications?filter=attention',
      action: due.length === 1 ? 'Open application' : 'Review follow-ups',
    };
  }
  const job = jobs.find((row) => ['preparing', 'interested'].includes(row.status));
  if (job) {
    const copy = `${job.job_title} at ${job.company_name}`;
    if (job.tailored_cv_id)
      return {
        title: 'Ready for review',
        copy,
        href: `/applications/${job.id}`,
        action: 'Open application',
      };
    return {
      title: 'Continue preparing',
      copy,
      href: `/tailor?applicationId=${job.id}`,
      action: hasCv ? 'Prepare documents' : 'Add a CV',
    };
  }
  if (!jobs.length && latestPack)
    return {
      title: 'Ready for review',
      copy: latestPack.title,
      href: `/tailored/${latestPack.id}`,
      action: 'Review documents',
    };
  if (!hasCv && careerFacts)
    return {
      title: 'Build your master CV',
      copy: `Start with ${countLabel(careerFacts, 'fact')} saved in your career history.`,
      href: '/cvs/generate',
      action: 'Preview your CV',
    };
  if (!jobs.length)
    return {
      title: 'Have a job advert handy?',
      copy: 'Paste the description to prepare your CV and cover letter.',
      href: '/tailor',
      action: 'Add the job description',
    };
  return {
    title: 'No follow-ups due',
    copy: 'See your upcoming reminders and past submissions.',
    href: '/applications/timeline',
    action: 'View timeline',
  };
}
