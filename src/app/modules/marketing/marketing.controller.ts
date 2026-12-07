/* eslint-disable @typescript-eslint/no-explicit-any */
import { Request, Response } from 'express';
import { MarketingService } from './marketing.service';

const resolveRequestOrigin = (req: Request): string | undefined => {
  const origin = req.headers.origin;
  if (typeof origin === 'string' && /^https?:\/\//i.test(origin)) return origin;
  return undefined;
};

const getSitemapXml = async (req: Request, res: Response) => {
  try {
    const xml = await MarketingService.buildSitemapXmlService(resolveRequestOrigin(req));
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(xml);
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const getRobotsTxt = (req: Request, res: Response) => {
  const host = req.get('host');
  const proto = req.protocol || 'https';
  const apiBase = host ? `${proto}://${host}` : undefined;
  const txt = MarketingService.buildRobotsTxtService(apiBase);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.status(200).send(txt);
};

const getCatalogFeedXml = async (req: Request, res: Response) => {
  try {
    const xml = await MarketingService.buildCatalogFeedXmlService(resolveRequestOrigin(req));
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).send(xml);
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const getCatalogFeedJson = async (req: Request, res: Response) => {
  try {
    const items = await MarketingService.buildCatalogItems(resolveRequestOrigin(req));
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).json({ success: true, count: items.length, data: items });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const getAttributionReport = async (req: Request, res: Response) => {
  try {
    const days = Number(req.query.days) || 30;
    const report = await MarketingService.getAttributionReportService(days);
    res.status(200).json({ success: true, data: report });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const getAbandonedCheckouts = async (req: Request, res: Response) => {
  try {
    const hours = Number(req.query.hours) || 48;
    const data = await MarketingService.getAbandonedCheckoutsService(hours);
    res.status(200).json({ success: true, count: data.length, data });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const broadcastMarketing = async (req: Request, res: Response) => {
  try {
    const result = await MarketingService.broadcastMarketingService(req.body);
    res.status(200).json({ success: true, message: 'Marketing broadcast dispatched', data: result });
  } catch (error: any) {
    res.status(error.status || 500).json({ success: false, message: error.message });
  }
};

const getMarketingStatus = async (_req: Request, res: Response) => {
  try {
    const status = await MarketingService.getMarketingStatusService();
    res.status(200).json({ success: true, data: status });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const MarketingController = {
  getSitemapXml,
  getRobotsTxt,
  getCatalogFeedXml,
  getCatalogFeedJson,
  getAttributionReport,
  getAbandonedCheckouts,
  broadcastMarketing,
  getMarketingStatus,
};
