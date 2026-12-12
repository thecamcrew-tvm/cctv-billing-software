# Development Handover

## Current Checkpoint
Existing CAM Crew Billing application. Do not recreate from scratch.

## Last Inspection
Permission filtering exists in:
- app/admin/dashboard/DashboardClient.jsx
- components/Shell.jsx
- lib/adminPermissions.js
- lib/adminSession.js

The service_billing template includes Dashboard, Service and New Invoice permissions.

## Next Task
Inspect SubAdminManagement.jsx and related API routes.
Verify default permissions and preserve custom permissions.
Confirm Super Admin access remains unchanged.
Run production build.

## Delivery Rules
- Update all four documentation files after every completed code update.
- Include all four files in the project root.
- Deliver only changed application files plus documentation.
- Never include secrets or environment files.
