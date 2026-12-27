// Event settings shared by the registration API and served to /register and /melonlusk.
// Files in api/ that start with "_" are not deployed as Vercel functions.

// Who can open /melonlusk (the dashboard). ADMIN_EMAILS (comma-separated) replaces this list when set.
const DEFAULT_ADMINS = ['sarthaktrivedi386@gmail.com', 'prakul.khebbur2024@vitstudent.ac.in', 'shampooconditionor@gmail.com'];

export function adminEmails() {
  const fromEnv = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  return fromEnv.length ? fromEnv : DEFAULT_ADMINS;
}

export const isAdmin = (email) => adminEmails().includes(String(email).toLowerCase());

// Registration and submissions close on 6 January 2027 at 11:59 AM, India time (extended from 27 December 2026).
// Submissions can also have their own date, set in the console (settings.js). Nothing has to be deployed for closing:
// the switches below turn themselves off. Move this date (and registrationCloses) to extend the deadline.
export const REGISTRATION_DEADLINE = '2027-01-06T11:59:59+05:30';
export const deadlinePassed = (now = Date.now()) => now > Date.parse(REGISTRATION_DEADLINE);

export const EVENT = {
  name: 'Makeathon 2027',
  teamMin: 3,
  teamMax: 5,
  submissionsMax: 3, // ideas one team can send; the OC reads them together and shortlists one or none
  // Shown in the welcome email (api/_lib/welcome-email.js). register.html and the home page carry their own copies of these words.
  dates: '19–20 Jan 2027',
  venue: 'Anna Auditorium, VIT Vellore',
  registrationCloses: '6 January 2027, 11:59 AM IST',
  prizePool: '₹1,00,000',
  contactEmail: 'enquiry@makeathon.in',
  // Five technical tracks with four problem statements each (from Makeathon27_Problem_Statements_v7), then
  // Open Innovation. A statement is { id, title, problem, brief }: /register lists the title and problem and
  // shows the brief once a team picks it. Teams can only pick ids listed here.
  tracks: [
    {
      id: 'faultwatch',
      name: 'FaultWatch',
      focus: "Fault detection and equipment reliability",
      statements: [
        {
          id: 'FW-01',
          title: "Transformer and Distribution Panel Thermal Overload",
          problem: "Transformers and distribution panels heat up slowly under overload or loose connections, and the first visible sign is usually a burnt panel or an outage.",
          brief: "Maintenance teams in campuses, factories and housing societies rely on periodic manual checks that miss slow heating trends. Build a low-cost monitor that tracks temperature and load, learns what normal looks like and warns before damage occurs. Work on a low-voltage scaled setup (for example a small transformer or resistive load with a heater to create a hotspot); no mains wiring. Demonstrate an induced hotspot or overload being flagged early.",
        },
        {
          id: 'FW-02',
          title: "Early Warning for Motor Bearing Failure",
          problem: "Bearings in motors, pumps and fans wear out with no visible sign until the motor seizes and a production line stops without warning.",
          brief: "Small and mid-size plants mostly run motors until they fail, because vibration analysers are expensive and need specialists to read. Build an affordable condition-monitoring unit using vibration, temperature or sound that tells a healthy bearing from a worn one and indicates how urgent the problem is. Demonstrate on a small motor in a healthy and a faulty (worn or unbalanced) state.",
        },
        {
          id: 'FW-03',
          title: "Conveyor Belt Slippage and Roller Misalignment",
          problem: "Conveyor belts that slip or drift off-track spill material, wear out belts and rollers, and halt the line, and the fault is usually noticed only after the damage is done.",
          brief: "Operators in warehouses, packaging lines, mining and bulk handling need to catch these faults while they are still small. Build a system that detects belt slip (for example drive speed versus belt speed), abnormal tracking and roller misalignment, and alerts before material flow is interrupted. Demonstrate on a small tabletop belt rig with induced slip and misalignment.",
        },
        {
          id: 'FW-04',
          title: "Hidden Leaks in Compressed Air, Gas and Coolant Lines",
          problem: "Small leaks in compressed-air, gas and refrigerant lines go unnoticed for months, wasting energy, slowly degrading cooling and pneumatic equipment, and creating a safety risk.",
          brief: "Facility teams in factories, cold stores and large buildings find leaks only when performance visibly drops. Build a system that detects gradual pressure decay, flow imbalance or leak sounds, narrows the leak down to a section of the line and estimates its severity. Demonstrate on a safe air-based setup with a controllable leak.",
        },
      ],
    },
    {
      id: 'vitalis',
      name: 'Vitalis',
      focus: "Worker safety, health monitoring and care delivery",
      statements: [
        {
          id: 'VI-01',
          title: "Repetitive Strain and Ergonomic Risk Monitoring",
          problem: "Workers who lift, bend or repeat the same motion for hours build up musculoskeletal injuries silently; by the time it hurts, the damage is done.",
          brief: "Line, warehouse, construction and desk workers, and the safety officers responsible for them, have no objective measure of this risk. Build a wearable or vision-based system that tracks posture and repetition, scores the risk against recognised ergonomic guidelines and gives real-time feedback. Demonstrate the same task done safely and unsafely.",
        },
        {
          id: 'VI-02',
          title: "Cold-Chain Protection for Vaccines and Medicines",
          problem: "Vaccines, insulin and blood products lose potency if they leave their temperature range even briefly, and in last-mile delivery nobody knows until it is too late.",
          brief: "Health workers carrying vaccines to rural health centres, pharmacies and blood banks need proof that what they deliver is still safe. Build a portable unit that actively holds the payload's temperature, logs it continuously, alerts on any excursion and keeps a record that shows whether a batch is still usable. Demonstrate holding the range while the outside temperature changes.",
        },
        {
          id: 'VI-03',
          title: "Smart Bedside Monitoring for Overloaded Hospital Wards",
          problem: "In crowded wards one nurse may cover many patients, so an IV running dry, a blocked line or a wrong drip rate can go unnoticed.",
          brief: "Nurses in government and small private hospitals need the bedside to tell them when something needs attention. The core task is non-invasive IV monitoring: drip rate, remaining fluid, and blockage or empty-bag detection, shown for many beds on one central view. Teams may extend it to other bedside needs, such as urine-bag level or a patient leaving the bed. Demonstrate with a safe water-based setup only.",
        },
        {
          id: 'VI-04',
          title: "Health Monitoring for Soldiers at High Altitude",
          problem: "At high-altitude posts such as Siachen and Ladakh, hypothermia, low oxygen and altitude sickness can turn serious within hours, and early signs are easy to miss in the field.",
          brief: "Troops at remote posts, and the medics responsible for them, have little continuous health data. Build a rugged, low-power wearable that tracks indicators such as oxygen saturation, body temperature and activity, recognises early warning patterns and alerts a medic or post commander, even with poor connectivity. Demonstrate live readings and an alert triggered by simulated abnormal values. This is a non-clinical prototype, not a medical device.",
        },
      ],
    },
    {
      id: 'cosmolith',
      name: 'Cosmolith',
      focus: "Autonomous navigation, mobility and logistics",
      statements: [
        {
          id: 'CO-01',
          title: "Autonomous Navigation Through Disaster Zones",
          problem: "After earthquakes, fires or building collapses, rescuers have to enter unstable, smoke-filled areas with no GPS, no network and no usable map, risking their lives just to look around.",
          brief: "Disaster response and fire-rescue teams need a machine that can go in first, and defence units face the same problem when GPS is jammed or denied. Build a small ground robot that explores an unknown arena on its own without GPS or cloud, avoids obstacles, builds a simple map of what it has covered, marks points of interest (for example a heat source or a marker) and returns to its start point. Demonstrate in a mock debris arena set up by the organisers.",
        },
        {
          id: 'CO-02',
          title: "Crowd-Aware Robot Navigation in Public Spaces",
          problem: "Service robots in busy places either freeze or push through crowds, which is unsafe and useless when crowds shift suddenly.",
          brief: "Hospitals, airports and railway stations are already deploying delivery and guide robots, and these, like robots used at events or during evacuations, need to move with people, not against them. Build a navigation system that senses crowd density and movement, chooses less congested routes, keeps a safe distance and re-plans live; it may also guide people along less crowded paths. Demonstrate in a space with moving people or obstacles.",
        },
        {
          id: 'CO-03',
          title: "Container Tracking and Yard Logistics for Ports",
          problem: "Ports and container yards move thousands of containers a day; misplaced containers and manual yard records cause search time, re-handling, delays and penalty charges.",
          brief: "Port terminals, inland container depots and logistics firms need to know where every container is and where it should go next. Build a system that identifies and tracks each container's position and movement, logs every move, flags misplaced, delayed or unauthorised transfers, and suggests placements that reduce re-handling. Demonstrate on a scaled yard with several tracked containers.",
        },
        {
          id: 'CO-04',
          title: "Convoy and Platooning for Autonomous Vehicles",
          problem: "Supply convoys and freight trucks travel in long lines with human drivers keeping distance by eye, which is tiring, wastes fuel and causes chain collisions when the lead vehicle brakes suddenly.",
          brief: "Defence logistics units, freight operators and factories running tugger trains need vehicles that follow each other safely and automatically. Build a platoon of at least three small vehicles in which the followers track the leader, hold a safe gap, share speed and braking over vehicle-to-vehicle communication and react together to a sudden stop or a lost link. Demonstrate the platoon on a test track with an emergency stop by the leader.",
        },
      ],
    },
    {
      id: 'live-wire',
      name: 'Live Wire',
      focus: "Power systems, renewable energy and storage",
      statements: [
        {
          id: 'LW-01',
          title: "Synchronised Multi-Node Energy Management for Distributed Networks",
          problem: "As homes, buildings and microgrids add their own solar, storage and loads, each node acts on its own; without communication and synchronisation they overload shared lines, waste energy and fail together.",
          brief: "Campus and microgrid operators, distribution utilities and housing societies with rooftop solar need their nodes to work as one system. Build a low-voltage network of at least three nodes, each with a small load, source or battery, that communicate, stay synchronised and coordinate actions such as load sharing or peak reduction, and keep working when a node or link drops. Demonstrate by taking one node or link offline.",
        },
        {
          id: 'LW-02',
          title: "Solar Power Plant Performance Monitoring and Fault Diagnosis",
          problem: "In a solar installation a few shaded, dirty or faulty panels drag down the output, and operators see only a total drop without knowing where or why.",
          brief: "Rooftop installers, campus facilities and solar plant maintenance teams need to find the weak section quickly. Build a monitoring system that compares output across panels or strings, diagnoses the likely cause (shading, soiling, heat or fault) and identifies the affected section. Demonstrate by inducing shading or a fault on one panel.",
        },
        {
          id: 'LW-03',
          title: "Safe Second Life for Discarded Batteries",
          problem: "Large numbers of lithium-ion batteries from EVs, laptops and phones are thrown away with much of their capacity left, but reusing them is risky because no one knows which cells are healthy and a bad cell can catch fire.",
          brief: "Recyclers, e-waste handlers, refurbishers and small energy-storage makers need a fast, safe way to decide which cells can be reused. Build a tester that grades used cells quickly from measurements such as internal resistance, voltage recovery and temperature rise under a short load (no full charge-discharge cycles), and a protected pack that uses the good cells safely with balancing and cut-offs. Demonstrate grading a set of used cells and running the repurposed pack. Low-voltage packs with protection only.",
        },
        {
          id: 'LW-04',
          title: "Recovering Braking Energy from Lifts, Hoists and Machines",
          problem: "Lifts, cranes, hoists and machines brake and lower loads many times a day, and that energy is usually burnt off as heat in brake resistors.",
          brief: "Building managers, factories and ports pay for this wasted energy on every cycle. Build a prototype that captures energy during lowering or braking, stores it (for example in supercapacitors or a battery) and reuses it on the next cycle or for an auxiliary load, with measured recovery efficiency. Demonstrate on a lifting or braking rig, showing energy recovered per cycle.",
        },
      ],
    },
    {
      id: 'cogniforge',
      name: 'CogniForge',
      focus: "Trustworthy and efficient edge intelligence",
      statements: [
        {
          id: 'CF-01',
          title: "Hardware Trust: Securing Edge Devices Against Tampering and Cloning",
          problem: "Edge devices such as meters, sensors and gateways sit in the open, where they can be copied, re-flashed or impersonated, and the network has no way to tell.",
          brief: "Device makers, utilities and industrial operators need devices that can prove they are genuine. Build a hardware-rooted mechanism, using a secure element or the microcontroller's built-in security features, that verifies a device's identity to a server or gateway and detects a cloned device, modified firmware or an opened enclosure. Demonstrate the detection or rejection of at least one tampering attempt.",
        },
        {
          id: 'CF-02',
          title: "Edge Intelligence for Hazardous Environments",
          problem: "In sewers, mines, tanks and chemical plants, toxic gas or low oxygen can kill within minutes, and cloud-dependent monitors fail exactly where there is no network.",
          brief: "Sanitation workers, miners and confined-space crews need warnings that work offline and instantly. Build an edge device that senses conditions such as toxic gases, low oxygen or extreme temperature, decides locally and raises alerts without cloud connectivity, ideally catching a rising trend before a limit is hit. Demonstrate with safe, controlled stimuli or simulated sensor inputs.",
        },
        {
          id: 'CF-03',
          title: "Energy-Harvesting Edge Computing with Power-Failure Recovery",
          problem: "Sensors in remote places need regular battery changes, and devices powered by harvested energy lose their work whenever the power dips.",
          brief: "Teams monitoring remote infrastructure, structures, farms or wearables need devices that run unattended for years. Build an edge device powered by a harvesting source (solar, vibration, thermal or RF) that performs a sensing or inference task, saves its state before power is lost and resumes correctly. Demonstrate by cutting power mid-task and showing recovery without lost progress.",
        },
        {
          id: 'CF-04',
          title: "Efficient AI Inference on Edge Devices",
          problem: "Useful AI models are too large, slow or power-hungry for the small devices where data is produced, so raw data is sent to the cloud at a cost in latency, bandwidth and privacy.",
          brief: "Developers of smart cameras, wearables and IoT products need models that run on-device. Optimise an AI model (for example by quantisation, pruning or distillation) to run on resource-constrained hardware, and measure the trade-off between inference speed, power use and accuracy against a baseline. Demonstrate on real hardware with measured numbers.",
        },
      ],
    },
    { id: 'open-innovation', name: 'Open Innovation', focus: 'Bring your own problem', statements: [], ownProblem: true },
  ],
  campuses: ['Vellore', 'Chennai', 'AP (Amaravati)', 'Bhopal'],
  genders: ['Female', 'Male', 'Non-binary', 'Prefer not to say'],
  educationLevels: ['Diploma', 'Undergraduate', 'Postgraduate', 'PhD', 'Other'],
  // Eligibility: students must be undergraduate or postgraduate; PhD scholars register as researchers.
  studentLevels: ['Undergraduate', 'Postgraduate'],
  // Manual switches. registrationOpen false = /register shows "starting soon" and profile, team and track changes are
  // refused. The two getters also close on their own after REGISTRATION_DEADLINE.
  get registrationOpen() { return !deadlinePassed(); },
  get registrationClosed() { return deadlinePassed(); },
  componentsOpen: true,
  get submissionsOpen() { return !deadlinePassed(); }, // the default; an admin can move the submission deadline (settings.js)
};
