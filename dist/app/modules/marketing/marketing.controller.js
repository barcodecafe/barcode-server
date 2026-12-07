"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MarketingController = void 0;
const marketing_service_1 = require("./marketing.service");
const resolveRequestOrigin = (req) => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && /^https?:\/\//i.test(origin))
        return origin;
    return undefined;
};
const getSitemapXml = (req, res) => __awaiter(void 0, void 0, void 0, function* () {
    try {
        const xml = yield marketing_service_1.MarketingService.buildSitemapXmlService(resolveRequestOrigin(req));
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.status(200).send(xml);
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});
const getRobotsTxt = (req, res) => {
    const host = req.get('host');
    const proto = req.protocol || 'https';
    const apiBase = host ? `${proto}://${host}` : undefined;
    const txt = marketing_service_1.MarketingService.buildRobotsTxtService(apiBase);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.status(200).send(txt);
};
const getCatalogFeedXml = (req, res) => __awaiter(void 0, void 0, void 0, function* () {
    try {
        const xml = yield marketing_service_1.MarketingService.buildCatalogFeedXmlService(resolveRequestOrigin(req));
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.status(200).send(xml);
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});
const getCatalogFeedJson = (req, res) => __awaiter(void 0, void 0, void 0, function* () {
    try {
        const items = yield marketing_service_1.MarketingService.buildCatalogItems(resolveRequestOrigin(req));
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.status(200).json({ success: true, count: items.length, data: items });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});
const getAttributionReport = (req, res) => __awaiter(void 0, void 0, void 0, function* () {
    try {
        const days = Number(req.query.days) || 30;
        const report = yield marketing_service_1.MarketingService.getAttributionReportService(days);
        res.status(200).json({ success: true, data: report });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});
const getAbandonedCheckouts = (req, res) => __awaiter(void 0, void 0, void 0, function* () {
    try {
        const hours = Number(req.query.hours) || 48;
        const data = yield marketing_service_1.MarketingService.getAbandonedCheckoutsService(hours);
        res.status(200).json({ success: true, count: data.length, data });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});
const broadcastMarketing = (req, res) => __awaiter(void 0, void 0, void 0, function* () {
    try {
        const result = yield marketing_service_1.MarketingService.broadcastMarketingService(req.body);
        res.status(200).json({ success: true, message: 'Marketing broadcast dispatched', data: result });
    }
    catch (error) {
        res.status(error.status || 500).json({ success: false, message: error.message });
    }
});
const getMarketingStatus = (_req, res) => __awaiter(void 0, void 0, void 0, function* () {
    try {
        const status = yield marketing_service_1.MarketingService.getMarketingStatusService();
        res.status(200).json({ success: true, data: status });
    }
    catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});
exports.MarketingController = {
    getSitemapXml,
    getRobotsTxt,
    getCatalogFeedXml,
    getCatalogFeedJson,
    getAttributionReport,
    getAbandonedCheckouts,
    broadcastMarketing,
    getMarketingStatus,
};
