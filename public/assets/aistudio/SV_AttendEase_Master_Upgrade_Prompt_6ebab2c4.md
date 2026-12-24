# SV AttendEase -- Master Application Upgrade Prompt

## Advanced Geofence Attendance, Permission Management, Leave Approval Workflow, Coordinator Management & Multi-Institution Role Administration

### 1. Project objective

Upgrade the **existing SV AttendEase application**. This is an
enhancement of the current application, not a request to rebuild it from
scratch.

Before making changes:

-   Inspect the existing source code, architecture, database schema,
    authentication, roles, permissions, UI components and workflows.
-   Preserve all existing working features.
-   Preserve existing staff records, attendance history, leave balances,
    login credentials and historical data.
-   Reuse the current architecture, database and components wherever
    possible.
-   Use safe, reversible database migrations.
-   Do not reset, overwrite or delete existing data.
-   Ensure the application works on desktop, tablet and mobile.
-   Use Indian Standard Time (`Asia/Kolkata`) for all attendance and
    approval calculations.

Do not create demo-only screens or buttons. Implement the complete
frontend, backend, database changes, validation, authorization and
workflows.

------------------------------------------------------------------------

# MODULE 1 -- AUTOMATIC GEOFENCE-BASED ATTENDANCE

## 1.1 Institution geofence configuration

Provide an institution-specific geofence configuration for authorised
roles.

Configurable fields:

-   Institution location/name.
-   Latitude and longitude.
-   Geofence radius in metres.
-   Location accuracy threshold.
-   Geofence enabled/disabled status.

Master and authorised institution administrators must be able to
configure the geofence for the relevant institution.

## 1.2 Automatic punch-in

When an authenticated staff member enters the institution geofence,
automatically create a punch-in event.

Record:

-   Staff ID and name.
-   Institution and department.
-   Attendance date.
-   Punch-in timestamp.
-   GPS coordinates and reported accuracy.
-   Event source: automatic GPS, manual entry or authorised correction.
-   Verification and processing status.

Prevent duplicate punch-ins for the same attendance session. If the
employee is already punched in, ignore repeated entry events.

## 1.3 Exit and re-entry behaviour

When a staff member has punched in and exits the geofence:

-   Do not immediately mark the employee as punched out.
-   Record the exact exit timestamp and location event.
-   Treat the exit as a pending exit until the employee returns or the
    end-of-day reconciliation runs.
-   If the employee re-enters, record the return timestamp.
-   Continue monitoring subsequent exits and returns.
-   Distinguish temporary exits, official college work, approved special
    permission, unapproved absence and final departure.

Maintain a chronological event history for every entry and exit.

## 1.4 End-of-day punch-out

If an employee exits the geofence and does not return before 11:59 PM
IST:

-   At the daily reconciliation, close the attendance session.
-   Use the original exit timestamp as the punch-out time, not 11:59 PM.
-   Store the reconciliation/processing timestamp separately.
-   Record the reason as `Auto Punch Out – No Return`.
-   Apply the applicable permission and attendance classification rules.

If the employee returns before 11:59 PM, record the re-entry and
continue monitoring. Do not treat a temporary exit as the final
punch-out.

## 1.5 GPS and background tracking limitations

Implement the most reliable location monitoring supported by the actual
platform and device.

-   Request location permission explicitly.
-   Show location permission and tracking status to the employee.
-   Handle poor GPS accuracy, internet disconnection and battery
    restrictions.
-   Prevent duplicate events caused by GPS fluctuations.
-   Use configurable entry/exit hysteresis and accuracy validation.
-   Queue events safely when offline and synchronise them when
    connectivity returns.
-   Provide authorised manual correction with mandatory reason and audit
    history.

Do not claim that a browser can continuously track location after it is
closed or when the operating system suspends it. If reliable background
tracking is not supported by the current web app, document the
limitation and recommend a supported PWA/native Android implementation.
Do not fabricate location events.

------------------------------------------------------------------------

# MODULE 2 -- DAILY PERMISSION MANAGEMENT

## 2.1 Daily entitlement and time window

Every staff member is entitled to **2 hours of ordinary permission per
working day**.

Permission calculation window:

-   Start: 8:15 AM.
-   End: 3:25 PM.

Calculate the cumulative time spent outside the institution geofence
during this window. Only eligible, unapproved exit intervals should
count against ordinary permission.

## 2.2 Exit and return calculation

Whenever an employee exits the geofence between 8:15 AM and 3:25 PM:

1.  Record the exact exit time.
2.  Do not immediately mark the employee as punched out.
3.  Start an exit interval.
4.  When the employee re-enters, record the return time.
5.  Calculate the eligible duration of that exit interval.
6.  Continue monitoring subsequent exits and returns.
7.  Accumulate all eligible exit durations for the working day.

Example:

-   First exit: 10:00 AM.
-   First return: 10:45 AM.
-   Second exit: 1:00 PM.
-   Second return: 2:30 PM.
-   Total ordinary permission used: 2 hours 15 minutes.

Do not reset the 2-hour allowance for each exit. It is a cumulative
daily allowance.

## 2.3 Attendance classification thresholds

Apply these exact thresholds to cumulative unapproved permission
duration:

  -----------------------------------------------------------------------
  Cumulative unapproved permission    Attendance classification
  ----------------------------------- -----------------------------------
  Up to and including 2 hours         Normal attendance

  More than 2 hours and up to and     Half-day leave
  including 3 hours 30 minutes        

  More than 3 hours 30 minutes        Full-day leave
  -----------------------------------------------------------------------

Boundary conditions:

-   Exactly 2 hours: normal attendance.
-   More than 2 hours: half-day leave.
-   Exactly 3 hours 30 minutes: half-day leave.
-   More than 3 hours 30 minutes: full-day leave.

Do not deduct leave automatically unless the applicable leave policy and
approval rules permit it. Record the calculated classification and any
required approval/adjustment separately. Prevent duplicate leave
deductions.

## 2.4 No return before 11:59 PM

If an employee exits during the permission window and does not return:

-   Keep the exit pending until end-of-day reconciliation.
-   At 11:59 PM IST, evaluate the pending exit.
-   If no approved special permission applies, use the original exit
    timestamp as punch-out time.
-   Calculate the applicable unapproved duration and attendance
    classification.
-   Preserve the original event and reconciliation history.

## 2.5 Permission dashboard

Display:

-   Daily permission entitlement: 2 hours.
-   Permission consumed.
-   Permission remaining.
-   Total exit duration.
-   Number of exits and returns.
-   Pending permission applications.
-   Approved and rejected permission.
-   Special permission duration.
-   Attendance classification.

------------------------------------------------------------------------

# MODULE 3 -- SPECIAL PERMISSION FOR OFFICIAL COLLEGE WORK

## 3.1 Purpose

Provide a separate **Special Permission** option for official
activities, such as:

-   College-related official work.
-   Placement activities.
-   University-related work.
-   Examination duties.
-   Official meetings.
-   Other authorised institutional activities.

## 3.2 Application fields

Allow staff to submit a special permission request with:

-   Date.
-   Expected exit time.
-   Expected return time.
-   Purpose/category.
-   Description.
-   Supporting document, if applicable.

## 3.3 Special permission rules

Ordinary permission rules must be bypassed only for the duration
explicitly approved as special permission by the concerned Department
HoD.

For approved special permission:

-   Do not count the approved interval against the 2-hour ordinary
    permission allowance.
-   Do not trigger half-day or full-day classification based on that
    approved interval.
-   Do not automatically punch out merely because the employee exits.
-   Continue recording the actual exit and re-entry events.
-   Retain the official duty duration and approval details.

If the actual exit/return differs from the approved period, flag the
difference for review. Do not automatically exempt time outside the
approved interval.

## 3.4 HoD approval

Every permission application must be routed to the employee's own
Department HoD.

HoD options:

1.  **GRANTED** -- Approve ordinary permission.
2.  **REJECTED** -- Reject the permission.
3.  **SPECIAL PERMISSION** -- Approve the request as official college
    duty for the specified interval.

Record:

-   HoD identity.
-   Decision.
-   Decision timestamp.
-   Remarks/reason.
-   Approved duration and category.

## 3.5 Rejected permission

If permission is rejected:

-   Treat the relevant exit duration as unapproved.
-   Apply the cumulative 2-hour, 3-hour-30-minute and attendance
    classification rules.
-   If the employee has not returned by 11:59 PM, use the original exit
    time as punch-out time.
-   Display the rejection in the employee's attendance and permission
    history.

Pending requests must remain pending and must not silently be treated as
approved. Define and display how pending intervals are handled at
end-of-day reconciliation; route exceptions to the HoD/admin for review
rather than granting an exemption automatically.

------------------------------------------------------------------------

# MODULE 4 -- TWO-LEVEL LEAVE APPROVAL: HOD THEN PRINCIPAL

Introduce a **Principal** role with the same institution-level
operational administration capabilities as Admin, subject to the
restrictions described in the role-permission matrix. Principal has
final authority over leave approval and revocation.

Preserve existing leave categories, entitlements, cycles, balances and
restrictions.

## 4.1 Staff leave application

When a staff member submits a leave application:

-   Route it first to the employee's Department HoD.
-   Do not show it in the Principal's pending approval queue until the
    HoD approves and forwards it.
-   Show the employee a clear status: `Pending with HoD`.

## 4.2 HoD decision options

The HoD must have three options:

### A. APPROVED AND FORWARD TO PRINCIPAL

-   Record the HoD's approval.
-   Forward the application to the Principal.
-   Only then make it visible in the Principal's pending approval queue.
-   Show the employee the status `Pending with Principal`.

### B. REJECTED

-   Reject the application at department level.
-   Do not forward it to the Principal.
-   Require or record rejection remarks.
-   Notify the employee.

### C. HOLD

-   Place the application on hold.
-   Record a mandatory reason.
-   Require the employee to meet the HoD in person.
-   The HoD must explicitly record that the meeting occurred before
    reconsidering the application.
-   Until then, keep the application on hold.

## 4.3 Principal decision options

The Principal must only see applications approved and forwarded by the
HoD.

Principal options:

-   **APPROVE:** Finalise the leave, update the leave status, deduct the
    appropriate balance according to existing policy, update the
    attendance calendar and notify the employee and HoD.
-   **REJECT:** Record the reason, update the status, notify the
    employee and HoD, and do not deduct leave.
-   **HOLD:** Record the reason and require the employee to meet the
    Principal in person.

## 4.4 Principal hold and reconsideration

When Principal places an application on hold:

-   The employee must meet the Principal in person.
-   Only the Principal can mark the meeting as completed and reconsider
    the application.
-   Until the meeting is recorded and the application reconsidered, it
    remains on hold.
-   Do not deduct leave balance while on hold.
-   The concerned HoD can view the status.

## 4.5 HoD access while Principal hold is active

When the Principal places an application on hold:

-   The respective HoD can view the application and hold status.
-   The HoD may reject the application or keep it on hold.
-   The HoD cannot approve or forward it directly while the Principal's
    hold is active.
-   The Principal retains final approval authority.

## 4.6 Principal leave revocation

Principal can revoke previously approved leave only up to **one calendar
day before the leave date**.

Requirements:

-   Disable normal revocation on the leave date and after the permitted
    deadline.
-   Require a mandatory revocation reason.
-   Preserve the original approval record.
-   Record who revoked it, when and why.
-   Restore the deducted leave balance exactly once.
-   Update the attendance calendar.
-   Notify the employee and HoD.
-   Maintain a complete audit trail.

Use the institution's configured timezone and an unambiguous deadline
calculation. Do not allow repeated revocation to restore leave balance
more than once.

## 4.7 Leave workflow statuses

Implement clear statuses:

-   Pending with HoD.
-   Approved by HoD -- Forwarded to Principal.
-   Rejected by HoD.
-   Hold by HoD.
-   Pending with Principal.
-   Approved by Principal.
-   Rejected by Principal.
-   Hold by Principal.
-   Meeting Completed -- Reconsideration Pending.
-   Revoked by Principal.

Enforce valid status transitions on the backend. Do not allow a user to
skip an approval stage.

------------------------------------------------------------------------

# MODULE 5 -- COORDINATOR MULTI-SELECT AND VISIBILITY

## 5.1 Multi-select Coordinator field

Convert the existing Coordinator field into a checkbox-based
multi-select component.

-   Allow multiple coordinators to be selected.
-   Display selected coordinators clearly.
-   Allow adding and removing selections.
-   Save coordinator IDs as proper relationships, not a comma-separated
    display string.
-   Prevent duplicate selections.
-   Support multiple coordinators in the same record.
-   Preserve historical records if a coordinator is later disabled or
    deleted.

## 5.2 Coordinator creation permissions

### HoD-created coordinators

-   HoD can create coordinators for their own department.
-   These coordinators must only be visible/selectable within that
    department.
-   Other departments must not see them.

### Admin-created coordinators

-   Admin can create institution-wide coordinators.
-   These can be visible to all departments, subject to visibility
    configuration.

### Master-created coordinators

-   Master can create and configure institution-level/global coordinator
    records according to the institution model.
-   Master can control coordinator and designation visibility.

### HR-created coordinators

-   HR can create coordinators for the Office department only.
-   HR-created coordinators must be visible only to the Office
    department.

## 5.3 Coordinator and designation visibility settings

Provide a configuration panel for Admin and Master, with scope limited
by role.

Allow authorised users to:

-   Choose which coordinators are visible to each department's HoD.
-   Choose which designations are visible to each department's HoD.
-   Enable or disable visibility.
-   Configure department-specific visibility.
-   Configure institution-specific visibility.

Do not expose another department's private coordinator records unless
explicitly authorised by visibility settings.

------------------------------------------------------------------------

# MODULE 6 -- HR ROLE

Create an independent **HR** role.

## 6.1 HR access

HR must have the same operational administrative access as Admin within
the assigned institution, including:

-   Staff management.
-   Attendance monitoring and authorised correction.
-   Leave monitoring.
-   Reports and analytics.
-   Coordinator management.
-   Designation management.
-   Department-related configuration.
-   Dashboard access.
-   Other existing institution-level Admin functions.

## 6.2 HR restrictions

-   HR-created coordinators must belong to the Office department only.
-   HR cannot create institution-wide coordinators.
-   HR cannot create or modify Master or Sub Master accounts.
-   HR cannot modify institution ownership or global platform settings.
-   HR must only access the institution assigned to the HR account.

Enforce these restrictions in backend authorization and data queries,
not only in the interface.

------------------------------------------------------------------------

# MODULE 7 -- SUB MASTER AND MULTI-INSTITUTION MANAGEMENT

Introduce a **Sub Master** role. Existing Master remains the highest
platform-level authority.

## 7.1 Sub Master creation and assignment

-   Only Master can create Sub Master accounts.
-   Only Master can assign an institution to a Sub Master.
-   Allow only one active Sub Master per institution.
-   Enforce this rule in the database with a uniqueness constraint or
    equivalent transaction-safe mechanism.
-   Master can deactivate or reassign a Sub Master.
-   Prevent duplicate active assignments during concurrent requests.

## 7.2 Sub Master permissions

A Sub Master can manage only their assigned institution, including:

-   Institution dashboard.
-   Staff management.
-   Department management.
-   HoD management.
-   Admin management.
-   HR management.
-   Attendance management.
-   Leave management.
-   Coordinator management.
-   Designation management.
-   Institution-level settings.
-   Reports and analytics.

## 7.3 Institution data isolation

Enforce strict institution-level data separation on every backend query
and API.

Example:

-   Sub Master A can access Institution A only.
-   Sub Master B can access Institution B only.
-   Neither Sub Master can view or modify the other's institution's
    records.

Sub Master cannot:

-   Access another institution's records.
-   Change Master-level settings.
-   Create another Sub Master.
-   Transfer staff between institutions without Master authorisation.
-   Modify global platform settings.

## 7.4 Master dashboard

Master retains platform-wide control:

-   Create, edit and deactivate institutions.
-   Assign, deactivate and reassign Sub Masters.
-   View all institution dashboards.
-   Manage institution-level role permissions.
-   Configure coordinator and designation visibility.
-   View institution-wise attendance and leave reports.

------------------------------------------------------------------------

# MODULE 8 -- ROLE-BASED ACCESS CONTROL

Implement a secure hierarchical role and permission system.

## 8.1 Role hierarchy

1.  MASTER
2.  SUB MASTER
3.  ADMIN
4.  PRINCIPAL
5.  HR
6.  HOD
7.  STAFF

## 8.2 Role permission matrix

### MASTER

-   Complete platform-level access.
-   Manage all institutions.
-   Create and assign Sub Masters.
-   Manage global and institution configurations.
-   Control coordinator/designation visibility.
-   Access consolidated reports.

### SUB MASTER

-   Manage one assigned institution.
-   Institution-level administration.
-   Cannot access another institution or Master functions.

### ADMIN

-   Full administrative access within the assigned institution.
-   Institution-wide coordinator creation.
-   Cannot modify Master-level settings.

### PRINCIPAL

-   Same institution-level operational administrative capabilities as
    Admin.
-   Final leave approval and revocation authority.
-   Cannot modify Master-level settings.

### HR

-   Same institution-level operational administrative capabilities as
    Admin, subject to HR-specific restrictions.
-   Can create Office-only coordinators.
-   Cannot modify Master-level settings.

### HOD

-   Department-specific access.
-   View and monitor department staff attendance.
-   Review, reject, hold or approve-and-forward leave applications.
-   Approve/reject ordinary permissions and grant special permission.
-   Create department-specific coordinators.
-   Cannot access other departments unless explicitly authorised.

### STAFF

-   View own attendance.
-   Apply for leave and permission.
-   View own attendance, leave and permission history.
-   Manage own profile within existing rules.

## 8.3 Security requirements

-   Enforce all permissions on the backend/database/API level.
-   Do not rely only on hiding UI elements.
-   Validate institution and department ownership for every operation.
-   Prevent privilege escalation and unauthorised role changes.
-   Use least-privilege access.
-   Log sensitive administrative actions.

------------------------------------------------------------------------

# MODULE 9 -- NOTIFICATIONS

Implement in-app notifications for:

1.  Automatic punch-in.
2.  Geofence exit.
3.  Geofence re-entry.
4.  Permission application.
5.  Permission granted.
6.  Permission rejected.
7.  Special permission granted.
8.  Leave application submitted.
9.  Leave approved by HoD.
10. Leave forwarded to Principal.
11. Leave approved by Principal.
12. Leave rejected.
13. Leave placed on hold.
14. Leave meeting recorded.
15. Leave revoked.
16. Attendance classified as half-day or full-day.

Deliver notifications only to the relevant staff member and authorised
HoD, Principal, HR, Admin, Sub Master or Master according to the
workflow.

------------------------------------------------------------------------

# MODULE 10 -- ATTENDANCE AND APPROVAL REPORTS

## 10.1 Staff attendance report

Display:

-   Staff name and ID.
-   Department and institution.
-   Date.
-   Punch-in and punch-out time.
-   Total working duration.
-   Geofence exit and return history.
-   Total permission consumed.
-   Approved and rejected permission.
-   Special permission duration.
-   Attendance classification.
-   Correction history.

## 10.2 HoD dashboard

Display:

-   Department-wise attendance.
-   Staff currently inside/outside geofence, only when reliable current
    location data is available.
-   Pending ordinary permissions.
-   Pending special permissions.
-   Pending leave applications.
-   Approved and rejected requests.
-   Half-day and full-day classifications.

## 10.3 Principal dashboard

Display:

-   Institution-wide attendance.
-   Department-wise attendance.
-   Leave applications pending Principal approval.
-   Approved and rejected leaves.
-   Held applications.
-   Leave revocation history.

## 10.4 Admin, HR and Sub Master dashboard

Display institution-wide information within the role's scope:

-   Attendance.
-   Department-wise staff details.
-   Leave and permission statistics.
-   Coordinator and designation management.
-   Attendance exceptions.
-   Excel and PDF exports.

## 10.5 Master dashboard

Display:

-   Institution-wise consolidated reports.
-   Institution comparisons.
-   Sub Master management.
-   Global coordinator visibility configuration.
-   Institution-level attendance and leave analytics.

------------------------------------------------------------------------

# MODULE 11 -- AUDIT LOGS AND DATA SECURITY

Record all important operations, including:

-   Punch-in and punch-out.
-   GPS entry and exit.
-   Permission submission and decisions.
-   Special permission decisions.
-   Leave application and workflow decisions.
-   Leave revocation.
-   Coordinator creation, update and deactivation.
-   Role creation and modification.
-   Institution assignments.
-   Attendance corrections.

Each audit record should include:

-   Actor/user ID and role.
-   Institution ID.
-   Department ID, where applicable.
-   Action performed.
-   Previous value.
-   New value.
-   Timestamp.
-   Remarks/reason.
-   Related record ID.

Ordinary users must not be able to modify or delete audit logs. Protect
logs from unauthorised alteration.

------------------------------------------------------------------------

# MODULE 12 -- UI/UX REQUIREMENTS

Maintain the existing SV AttendEase visual identity. Do not redesign the
entire application unnecessarily.

Implement:

-   Responsive dashboards.
-   Modern cards and tables consistent with the existing design.
-   Checkbox-based Coordinator multi-select.
-   Clear approval status indicators.
-   Role-specific navigation.
-   Search and filtering.
-   Date-range filters.
-   Excel/PDF exports.
-   Mobile-friendly attendance screen.
-   GPS permission and tracking status.
-   Permission balance indicator.
-   Pending approval notifications.

Each role must see only the pages and actions permitted to that role.

------------------------------------------------------------------------

# MODULE 13 -- DATABASE AND BACKEND IMPLEMENTATION

Before changing the database:

1.  Inspect the existing schema and relationships.
2.  Identify current attendance, leave, staff, department, institution,
    coordinator, designation and user tables.
3.  Reuse existing entities where appropriate.
4.  Add new tables/columns only when necessary.
5.  Preserve existing records and relationships.
6.  Create safe, reversible migrations.
7.  Add appropriate foreign keys, indexes and constraints.
8.  Use transactions for approval and leave balance updates.
9.  Prevent duplicate attendance records and duplicate leave deductions.
10. Use `Asia/Kolkata` consistently for business-day calculations.

Suggested entities, subject to the existing schema:

-   GeofenceConfigurations.
-   GeofenceEvents.
-   DailyPermissionSummary.
-   PermissionApplications.
-   SpecialPermissionApplications.
-   LeaveApprovalHistory.
-   LeaveRevocationHistory.
-   InstitutionSubMasters.
-   CoordinatorVisibility.
-   DesignationVisibility.
-   AuditLogs.
-   NotificationRecords.

Do not create a parallel database system if the existing schema can be
extended safely.

------------------------------------------------------------------------

# MODULE 14 -- MANDATORY TESTING

## 14.1 Geofence tests

-   Enter geofence: automatic punch-in.
-   Exit geofence: no immediate punch-out.
-   Return to geofence: record re-entry and continue.
-   Multiple exits and returns.
-   No return until 11:59 PM.
-   Duplicate GPS events.
-   Poor GPS accuracy.
-   Internet disconnection and later synchronisation.
-   Location permission disabled.
-   Background tracking unavailable.

## 14.2 Permission tests

-   1 hour: normal attendance.
-   Exactly 2 hours: normal attendance.
-   2 hours 15 minutes: half-day classification.
-   Exactly 3 hours 30 minutes: half-day classification.
-   3 hours 31 minutes: full-day classification.
-   Multiple exits with cumulative calculation.
-   Approved special permission.
-   Rejected permission.
-   Pending permission.
-   No return before midnight.

## 14.3 Leave tests

-   Staff submits leave.
-   HoD approves and forwards.
-   Principal approves.
-   Principal rejects.
-   HoD rejects.
-   HoD places on hold.
-   Principal places on hold.
-   Meeting completion and reconsideration.
-   Principal revokes approved leave within the permitted deadline.
-   Leave balance restoration exactly once.
-   Revocation blocked after the deadline.
-   Unauthorised workflow transitions blocked.

## 14.4 Coordinator tests

-   HoD creates department-specific coordinator.
-   Admin creates institution-wide coordinator.
-   HR creates Office-only coordinator.
-   Master controls visibility.
-   Multiple coordinator IDs are saved correctly.
-   Disabled/deactivated options do not break historical records.

## 14.5 Role and institution tests

-   Master creates Sub Master.
-   Only one active Sub Master per institution.
-   Sub Master cannot access another institution.
-   Principal has appropriate Admin-level operational access.
-   HR has appropriate Admin-level operational access.
-   HR coordinator restriction works.
-   HoD cannot access unauthorised departments.
-   Staff cannot access administrative functions.
-   Direct API requests cannot bypass role or institution restrictions.

------------------------------------------------------------------------

# MODULE 15 -- IMPLEMENTATION SEQUENCE

Implement in phases. After each phase, test the feature and existing
related functionality before proceeding.

1.  Inspect existing application and document the architecture.
2.  Prepare database migration plan and role-permission matrix.
3.  Implement geofence attendance engine.
4.  Implement cumulative daily permission calculations.
5.  Implement special permission and HoD approval.
6.  Implement HoD-to-Principal leave approval workflow.
7.  Implement Coordinator multi-select and visibility.
8.  Implement HR role.
9.  Implement Sub Master and multi-institution isolation.
10. Implement notifications, dashboards, reports and audit logs.
11. Perform regression testing of all existing features.
12. Prepare deployment and rollback instructions.

------------------------------------------------------------------------

# FINAL ACCEPTANCE CONDITIONS

The upgrade is complete only when:

1.  All existing features continue to work.
2.  Existing records and balances are preserved.
3.  Geofence attendance works within supported device capabilities.
4.  Permission calculations follow the exact thresholds.
5.  Special permission bypasses ordinary permission rules only after
    approval and only for the approved interval.
6.  Every permission application is routed to the concerned Department
    HoD.
7.  Leave follows the mandatory HoD → Principal workflow.
8.  Principal can hold, approve, reject and revoke leave according to
    the specified rules.
9.  Coordinator multi-select and department-specific visibility work
    correctly.
10. HR has the required Admin-level operational access with Office-only
    coordinator creation.
11. Master can assign only one active Sub Master per institution.
12. Institution-level data isolation is enforced in backend APIs and
    database queries.
13. Unauthorised roles cannot bypass approval workflows.
14. Critical operations have audit logs.
15. Existing functionality passes regression testing.
16. The application is ready for deployment with documented limitations.

## FINAL INSTRUCTION TO THE APP BUILDER

Do not simply create UI screens or demo buttons. Implement the complete
frontend, backend, database migrations, validation, authorisation,
calculations and approval workflows.

Do not remove existing working functionality or existing user data.

If a requirement conflicts with the current architecture or database,
analyse the conflict and implement a backward-compatible solution. Do
not silently change business rules.

At completion, provide:

-   Features implemented.
-   Database changes and migrations.
-   Updated role-permission matrix.
-   Test results.
-   Known technical limitations.
-   Deployment instructions.
-   Backup and rollback instructions.

**Project name: SV AttendEase -- Advanced Institutional Attendance and
Leave Management System.**
