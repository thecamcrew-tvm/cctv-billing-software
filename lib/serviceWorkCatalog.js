export const CUSTOM_PROGRESS = "custom";
export const CUSTOM_PROGRESS_MAX = 120;
export const PRODUCT_DETAILS_MAX = 300;
export const DESCRIPTION_MAX = 2000;
export const EQUIPMENT_BLOCK_MESSAGE = "Return all collected equipment before closing this service request.";

const CUSTOM_OPTION = { id: CUSTOM_PROGRESS, label: "Custom Work Progress" };

export const WORK_CATEGORIES = [
  { id: "inspection", label: "Inspection & Diagnosis", options: [
    { id: "site_visit_scheduled", label: "Site Visit Scheduled" },
    { id: "site_visit_completed", label: "Site Visit Completed" },
    { id: "inspection_started", label: "Inspection Started" },
    { id: "inspection_completed", label: "Inspection Completed" },
    { id: "fault_identified", label: "Fault Identified" },
    { id: "remote_troubleshooting", label: "Remote Troubleshooting" },
    CUSTOM_OPTION,
  ] },
  { id: "cctv", label: "CCTV & Surveillance", options: [
    { id: "camera_checking", label: "Camera Checking" },
    { id: "camera_installation", label: "Camera Installation" },
    { id: "camera_replacement", label: "Camera Replacement" },
    { id: "camera_alignment", label: "Camera Alignment" },
    { id: "dvr_nvr_checking", label: "DVR / NVR Checking" },
    { id: "hard_disk_replacement", label: "Hard Disk Replacement" },
    { id: "recording_configuration", label: "Recording Configuration" },
    { id: "playback_testing", label: "Playback Testing" },
    { id: "remote_viewing_configuration", label: "Remote Viewing Configuration" },
    CUSTOM_OPTION,
  ] },
  { id: "networking", label: "Networking & Cabling", options: [
    { id: "network_checking", label: "Network Checking" },
    { id: "cable_testing", label: "Cable Testing" },
    { id: "cable_replacement", label: "Cable Replacement" },
    { id: "cable_installation", label: "Cable Installation" },
    { id: "router_configuration", label: "Router Configuration" },
    { id: "switch_configuration", label: "Switch Configuration" },
    { id: "ip_configuration", label: "IP Configuration" },
    { id: "poe_testing", label: "PoE Testing" },
    CUSTOM_OPTION,
  ] },
  { id: "access_control", label: "Access Control", options: [
    { id: "device_checking", label: "Device Checking" },
    { id: "biometric_configuration", label: "Biometric Configuration" },
    { id: "door_lock_installation", label: "Door Lock Installation" },
    { id: "door_lock_replacement", label: "Door Lock Replacement" },
    { id: "attendance_configuration", label: "Attendance Configuration" },
    { id: "access_permission_configuration", label: "Access Permission Configuration" },
    CUSTOM_OPTION,
  ] },
  { id: "automation", label: "Security & Automation", options: [
    { id: "alarm_checking", label: "Alarm Checking" },
    { id: "sensor_checking", label: "Sensor Checking" },
    { id: "sensor_replacement", label: "Sensor Replacement" },
    { id: "gate_automation", label: "Gate Automation" },
    { id: "device_configuration", label: "Device Configuration" },
    { id: "automation_programming", label: "Automation Programming" },
    { id: "system_integration", label: "System Integration" },
    CUSTOM_OPTION,
  ] },
  { id: "installation", label: "Installation", options: [
    { id: "site_survey", label: "Site Survey" },
    { id: "installation_started", label: "Installation Started" },
    { id: "wiring_in_progress", label: "Wiring in Progress" },
    { id: "device_mounting", label: "Device Mounting" },
    { id: "installation_completed", label: "Installation Completed" },
    CUSTOM_OPTION,
  ] },
  { id: "repair", label: "Repair & Maintenance", options: [
    { id: "work_started", label: "Work Started" },
    { id: "product_checking", label: "Product Checking" },
    { id: "repair_in_progress", label: "Repair in Progress" },
    { id: "component_replacement", label: "Component Replacement" },
    { id: "awaiting_spare_parts", label: "Awaiting Spare Parts" },
    { id: "amc_service", label: "AMC Service" },
    { id: "preventive_maintenance", label: "Preventive Maintenance" },
    { id: "repair_completed", label: "Repair Completed" },
    { id: "ready_for_return", label: "Ready for Return" },
    { id: "product_returned", label: "Product Returned" },
    CUSTOM_OPTION,
  ] },
  { id: "testing", label: "Testing", options: [
    { id: "testing_in_progress", label: "Testing in Progress" },
    { id: "final_testing", label: "Final Testing" },
    { id: "system_commissioning", label: "System Commissioning" },
    { id: "customer_demonstration", label: "Customer Demonstration" },
    CUSTOM_OPTION,
  ] },
  { id: "pending", label: "Pending & Follow-up", options: [
    { id: "awaiting_approval", label: "Awaiting Approval" },
    { id: "awaiting_materials", label: "Awaiting Materials" },
    { id: "awaiting_delivery", label: "Awaiting Delivery" },
    { id: "follow_up_required", label: "Follow-up Required" },
    { id: "work_on_hold", label: "Work On Hold" },
    CUSTOM_OPTION,
  ] },
  { id: "other", label: "Other", options: [
    CUSTOM_OPTION,
  ] },
];

export function findWorkCategory(id) {
  return WORK_CATEGORIES.find((entry) => entry.id === id);
}

export function findWorkProgress(categoryId, progressId) {
  return findWorkCategory(categoryId)?.options.find((entry) => entry.id === progressId);
}

export function businessDate(now = Date.now()) {
  return new Date(now + 330 * 60 * 1000).toISOString().slice(0, 10);
}

export function formatBusinessDate(value) {
  const [year, month, day] = String(value || "").split("-");
  return day ? [day, month, year].join("-") : "";
}

export function equipmentStatus(date, returned = false, today = businessDate()) {
  if (returned) return "Returned";
  if (date && date < today) return "Overdue";
  if (date === today) return "Due Today";
  return "At Workshop";
}

