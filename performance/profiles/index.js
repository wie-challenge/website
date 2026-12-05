import { parseCampaign, k6Scenario } from '../config/campaign.js';

// Configuration parsing is intentionally pure. Approval and qualification belong
// to execution.js, after the launcher has validated targets and run preflight.
export function selectProfile(name, env) {
  const campaign = parseCampaign(name, env);
  return { maxVUs: campaign.vus, campaign, options: k6Scenario(campaign) };
}
