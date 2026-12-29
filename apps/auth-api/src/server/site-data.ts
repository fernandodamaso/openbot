import { isAgentTemplateId } from "@openbot/contracts/agent-template-links";
import type { MarketplaceAgentDetail } from "@openbot/contracts/ipc";
import { isMarketplaceAgentId, isMarketplaceSkillSlug } from "@openbot/contracts/marketplace-links";
import { isReferralCode } from "@openbot/contracts/referral";
import type { MarketplaceAgentListing, MarketplaceAgentView, MarketplaceSkillView } from "../lib/marketplace";
import { LIST_PRICE_PLANS, type PricingOffer, type PricingVisitor } from "../lib/pricing-page";
import { BillingError } from "./billing-errors";
import type { BillingService } from "./billing-service";
import { runApiEffect } from "./effect-runtime";
import {
  readAgentCatalog,
  readMarketplaceSitemapListings,
  readSkillCatalog,
  skillCategory,
} from "./marketplace-catalog";
import {
  requestAgentMarketplace,
  requestAgentTemplates,
  requestAuthService,
  requestBillingService,
  requestCreditMedia,
  requestHostedSiteService,
  requestReferrals,
  requestSkillMarketplace,
} from "./request-auth";

function isNotFoundError(error: unknown): boolean {
  return error instanceof Error && "status" in error && error.status === 404;
}

export const siteData = {
  readAgentCatalog,
  readSkillCatalog,
  readMarketplaceSitemapListings,
  hostedArtifact(label: string) {
    return runApiEffect(requestHostedSiteService().page(label));
  },
  async agentTemplate(data: string) {
    if (!isAgentTemplateId(data)) return null;
    try {
      return await runApiEffect(requestAgentTemplates().get(data));
    } catch (error) {
      if (isNotFoundError(error)) return null;
      throw error;
    }
  },
  async agentListing(data: string): Promise<MarketplaceAgentListing | null> {
    if (!isMarketplaceAgentId(data)) return null;
    let detail: MarketplaceAgentDetail;
    try {
      detail = await runApiEffect(requestAgentMarketplace().getListing(data));
    } catch (error) {
      if (isNotFoundError(error)) return null;
      throw error;
    }
    const agent: MarketplaceAgentView = {
      ...detail,
      routines: detail.routines.map(({ name, active, schedule }) => ({ name, active, schedule })),
    };
    const ids = [...new Set(detail.skills.map((skill) => skill.skillId))];
    const skills = await runApiEffect(requestSkillMarketplace().summariesByIds(ids));
    return { agent, skills: skills.map((skill) => ({ ...skill, category: skillCategory(skill.category) })) };
  },
  async skill(data: string): Promise<MarketplaceSkillView | null> {
    if (!isMarketplaceSkillSlug(data)) return null;
    try {
      const skill = await runApiEffect(requestSkillMarketplace().pageBySlug(data));
      return { ...skill, category: skillCategory(skill.category) };
    } catch (error) {
      if (isNotFoundError(error)) return null;
      throw error;
    }
  },
  async referral(data: string) {
    if (!isReferralCode(data)) return { found: false, inviterName: null };
    const inviter = await runApiEffect(requestReferrals().inviter(data));
    return { found: inviter !== null, inviterName: inviter?.firstName ?? null };
  },
  async credits() {
    try {
      const catalog = await runApiEffect(requestCreditMedia().catalog());
      return catalog.models;
    } catch (error) {
      console.warn("credits: media prices did not load", error instanceof BillingError ? error.code : "unexpected");
      return [];
    }
  },
  async pricing(inEu: boolean, visitor?: PricingVisitor): Promise<PricingOffer> {
    const billing = requestBillingService();
    if (!billing) return { plans: LIST_PRICE_PLANS, inEu };
    const [plans, subject] = await Promise.all([serverPlans(billing), visitor ? intervalSubject(visitor) : null]);
    const offer: PricingOffer = { plans: plans ?? LIST_PRICE_PLANS, inEu };
    const licenseTrialEnd = plans ? billing.license.trialEnd() : null;
    if (licenseTrialEnd !== null) offer.licenseTrialEnd = licenseTrialEnd;
    if (subject !== null) offer.defaultInterval = billing.defaultInterval(subject);
    return offer;
  },
};

async function serverPlans(billing: BillingService): Promise<PricingOffer["plans"] | null> {
  try {
    return (await runApiEffect(billing.catalog())).plans;
  } catch (error) {
    console.warn("pricing: server prices did not load", error instanceof BillingError ? error.code : "unexpected");
    return null;
  }
}

async function intervalSubject(visitor: PricingVisitor): Promise<string> {
  const signedOut = `visitor:${visitor.visitorKey}`;
  if (!visitor.sessionToken) return signedOut;
  try {
    const user = await runApiEffect(requestAuthService().authenticate(visitor.sessionToken, "replica"));
    return user?.id ?? signedOut;
  } catch {
    console.warn("pricing: the session did not load");
    return signedOut;
  }
}
