import { Router } from 'express';
import publicRoutes from './public';
import usersRoutes from './users';
import assessmentsRoutes from './assessments';
import reportsRoutes from './reports';
import paymentsRoutes from './payments';
import adminRoutes from './admin';

const router = Router();

router.use(publicRoutes); // /api/health, /api/pricing, /api/public/*
router.use('/users', usersRoutes);
router.use('/assessments', assessmentsRoutes);
// Report routes mix /assessments/:id/reports and /reports/:id/pdf
router.use(reportsRoutes);
// Payments router serves /assessments/:id/checkout AND /payments/* paths,
// so it is mounted at the API root with fully-qualified route paths.
router.use(paymentsRoutes);
router.use('/admin', adminRoutes);

export default router;