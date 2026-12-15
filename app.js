const elements = {
    canvas: document.querySelector("#graph"),
    graphStage: document.querySelector("#graph-stage"),
    fileInput: document.querySelector("#file-input"),
    jsonEditor: document.querySelector("#json-editor"),
    status: document.querySelector("#status"),
    selection: document.querySelector("#selection"),
    addNode: document.querySelector("#add-node"),
    addResource: document.querySelector("#add-resource"),
    addAgent: document.querySelector("#add-agent"),
    addEdge: document.querySelector("#add-edge"),
    deleteSelected: document.querySelector("#delete-selected"),
    applyJson: document.querySelector("#apply-json"),
    formatJson: document.querySelector("#format-json"),
    openFile: document.querySelector("#open-file"),
    download: document.querySelector("#download"),
    runSimulation: document.querySelector("#run-simulation"),
    viewResults: document.querySelector("#view-results"),
    valueDialog: document.querySelector("#value-dialog"),
    valueForm: document.querySelector("#value-form"),
    valueDialogTitle: document.querySelector("#value-dialog-title"),
    valueLabel: document.querySelector("#value-label"),
    valueInput: document.querySelector("#value-input"),
    valueHelp: document.querySelector("#value-help"),
    analyzeInterdependence: document.querySelector("#analyze-interdependence"),
    analyzeCycles: document.querySelector("#analyze-cycles"),
    analyzeBetweenness: document.querySelector("#analyze-betweenness"),
    clearAnalysis: document.querySelector("#clear-analysis"),
    tooltip: document.querySelector("#analytic-tooltip"),
    toggleLayers: document.querySelector("#toggle-layers"),
    showCompetencyLayer: document.querySelector("#show-competency-layer"),
    showAuthorityLayer: document.querySelector("#show-authority-layer"),
    editCompetencyLayer: document.querySelector("#edit-competency-layer"),
    editAuthorityLayer: document.querySelector("#edit-authority-layer"),
    agentLayerLegend: document.querySelector("#agent-layer-legend"),
    toggleTutorial: document.querySelector("#toggle-tutorial"),
    tutorialPanel: document.querySelector("#tutorial-panel"),
    tutorialDynamicText: document.querySelector("#tutorial-dynamic-text"),
    tutorialNextBtn: document.querySelector("#tutorial-next-btn"),
    tutorialDismissBtn: document.querySelector("#tutorial-dismiss-btn"),
    nodeContextMenu: document.querySelector("#node-context-menu"),
    nodeContextForm: document.querySelector("#node-context-form"),
    nodeNameInput: document.querySelector("#node-name-input"),
    modelElementTypeInput: document.querySelector("#model-element-type-input"),
    nodeTypeInput: document.querySelector("#node-type-input"),
    nodeTypeAdd: document.querySelector("#node-type-add"),
    nodeTypeChips: document.querySelector("#node-type-chips"),
    nodeMacroTypesField: document.querySelector("#node-macro-types-field"),
    nodeDurationInput: document.querySelector("#node-duration-input"),
    nodeContextCancel: document.querySelector("#node-context-cancel"),
    nodeTypesList: document.querySelector("#node-types-list"),
    agentRolesSection: document.querySelector("#agent-roles-section"),
    agentRolesList: document.querySelector("#agent-roles-list"),
    agentRolesEmpty: document.querySelector("#agent-roles-empty"),
    groupByFunction: document.querySelector("#group-by-function"),
    groupByFunctionSummary: document.querySelector("#group-by-function-summary"),
    groupByFunctionOptions: document.querySelector("#group-by-function-options"),
    groupByFunctionTypeOptions: document.querySelector("#group-by-function-type-options"),
    clearFunctionGrouping: document.querySelector("#group-by-function-off"),
    functionGroupOverlay: document.querySelector("#function-group-overlay"),
    functionGroupLabelOverlay: document.querySelector("#function-group-label-overlay"),
    roleMismatchOverlay: document.querySelector("#role-mismatch-overlay"),
    roleLayerControl: document.querySelector("#role-layer-control")
};

const modelUrl = "./example-model.json";
let model = null;
let cy = null;
let dragAndDrop = null;
let activeFileName = "example-model.json";
let saveDialogValue = null;
let simulationEnabled = false;
let resultsUrlTemplate = null;
let nodeSelectionOrder = [];
let currentNodeForMenu = null;
let selectedNodeTypesInMenu = new Set();
let selectedFunctionTypes = new Set();

// Keep exactly one node-position map for each graph view. Authority and
// Competency are editable role layers within a view, not separate layouts.
let nodePositions = new Map(); // Standard view positions
let layeredNodePositions = new Map(); // JSAT Layered view positions
let renderedLayeredView = false;
const savedGraphViewports = { standard: null, layered: null };
const hasRenderedView = { standard: false, layered: false };
let isLayeredView = false;
let visibleRoleLayers = new Set(["authority"]);
let editableRoleLayer = "authority";

// These are the four canonical layers used by the JSAT layered view. The
// selected layer is stored in UserData.JSATLayer, while Type retains the
// structural model value required by graph behavior and simulation code.
const JSAT_LAYER_DEFINITIONS = [
    { key: "synchrony", label: "1. Synchrony Layer (Coordination)", modelType: "SynchronyFunction", index: 0 },
    { key: "coordination-grounding", label: "2. Coordination Grounding", modelType: "BaseEnvironmentResource", index: 1 },
    { key: "distributed-work", label: "3. Distributed Work", modelType: "DistributedWorkFunction", index: 2 },
    { key: "taskwork-resources", label: "4. Taskwork Resources", modelType: "BaseEnvironmentResource", index: 3 }
];
const JSAT_LAYER_BY_KEY = new Map(JSAT_LAYER_DEFINITIONS.map((layer) => [layer.key, layer]));

// Browser-local layout remains a fallback for older models. The model JSON is
// now the source of truth and stores exactly two coordinates per node.
function layoutStorageKey(fileName = activeFileName) {
    return `jsat-node-layout-v3:${String(fileName || "untitled")}`;
}

function legacyLayoutStorageKey(fileName = activeFileName) {
    return `jsat-node-layout-v2:${String(fileName || "untitled")}`;
}

function serializePositionMap(positionMap) {
    return Object.fromEntries(Array.from(positionMap.entries()).filter(([, p]) =>
        p && Number.isFinite(p.x) && Number.isFinite(p.y)
    ).map(([id, p]) => [id, { x: p.x, y: p.y }]));
}

const POSITION_VIEW_NAMES = { standard: "Standard", layered: "Layered" };

function validNodePosition(position) {
    return position && typeof position === "object" &&
        Number.isFinite(position.x) && Number.isFinite(position.y);
}

// Read both the current two-position format and the previous nested format.
// In legacy files, prefer the Authority coordinate, falling back to
// Competency when Authority was never saved for that view.
function getEmbeddedViewPosition(saved, viewName) {
    const candidate = saved?.[viewName];
    if (validNodePosition(candidate)) return candidate;
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
    if (validNodePosition(candidate.Authority)) return candidate.Authority;
    if (validNodePosition(candidate.Competency)) return candidate.Competency;
    return null;
}

// Import coordinates embedded in each node's UserData. These take precedence
// over browser-local layouts so a shared JSON file opens in the author's layout.
function hydrateNodePositionsFromModel() {
    if (!model?.GraphData?.Nodes) return;
    for (const [nodeId, node] of Object.entries(model.GraphData.Nodes)) {
        const saved = node?.UserData?.Position;
        if (!saved || typeof saved !== "object" || Array.isArray(saved)) continue;
        for (const [viewKey, viewName] of Object.entries(POSITION_VIEW_NAMES)) {
            const position = getEmbeddedViewPosition(saved, viewName);
            if (validNodePosition(position)) {
                getPositionMap(viewKey).set(nodeId, { x: position.x, y: position.y });
            }
        }
    }
}

// Persist exactly one coordinate pair for each of the two graph views.
function persistNodePositionsToModel() {
    if (!model?.GraphData?.Nodes) return;
    for (const [nodeId, node] of Object.entries(model.GraphData.Nodes)) {
        const positionData = {};
        for (const [viewKey, viewName] of Object.entries(POSITION_VIEW_NAMES)) {
            const position = getPositionMap(viewKey).get(nodeId);
            if (!validNodePosition(position)) continue;
            positionData[viewName] = { x: position.x, y: position.y };
        }

        if (!node.UserData || typeof node.UserData !== "object" || Array.isArray(node.UserData)) {
            node.UserData = {};
        }
        if (Object.keys(positionData).length) node.UserData.Position = positionData;
        else delete node.UserData.Position;
    }
}

function getPositionMap(viewKey) {
    return viewKey === "layered" ? layeredNodePositions : nodePositions;
}

function persistLayout() {
    if (!model) return;
    const payload = {
        standard: {
            nodes: serializePositionMap(nodePositions),
            viewport: savedGraphViewports.standard
        },
        layered: {
            nodes: serializePositionMap(layeredNodePositions),
            viewport: savedGraphViewports.layered
        }
    };
    try {
        localStorage.setItem(layoutStorageKey(), JSON.stringify(payload));
    } catch (error) {
        // The in-memory maps still protect the current session if storage is blocked.
        console.warn("JSAT layout could not be saved to browser storage:", error);
    }
}

function loadPersistedLayout(fileName) {
    nodePositions = new Map();
    layeredNodePositions = new Map();
    savedGraphViewports.standard = null;
    savedGraphViewports.layered = null;
    hasRenderedView.standard = false;
    hasRenderedView.layered = false;

    try {
        // Prefer the v3 two-view layout, but migrate older v2 local layouts.
        const raw = localStorage.getItem(layoutStorageKey(fileName)) ??
            localStorage.getItem(legacyLayoutStorageKey(fileName));
        if (!raw) return;
        const saved = JSON.parse(raw);
        const loadMap = (target, source, onlyMissing = false) => {
            for (const [id, p] of Object.entries(source || {})) {
                if ((!onlyMissing || !target.has(id)) && p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
                    target.set(id, { x: p.x, y: p.y });
                }
            }
        };
        loadMap(nodePositions, saved.standard?.nodes);
        // Legacy v2 had separate role-layer maps; collapse them to one
        // Standard coordinate, preferring Authority where both are present.
        loadMap(nodePositions, saved.standard?.competencyNodes, true);
        loadMap(layeredNodePositions, saved.layered?.nodes);
        loadMap(layeredNodePositions, saved.layered?.competencyNodes, true);
        const validViewport = (v) => v && v.pan && Number.isFinite(v.pan.x) &&
            Number.isFinite(v.pan.y) && Number.isFinite(v.zoom) && v.zoom > 0;
        if (validViewport(saved.standard?.viewport)) {
            savedGraphViewports.standard = saved.standard.viewport;
        }
        if (validViewport(saved.layered?.viewport)) {
            savedGraphViewports.layered = saved.layered.viewport;
        }
    } catch (error) {
        console.warn("JSAT layout could not be loaded from browser storage:", error);
    }
}

let isTutorialMode = true;

// Tutorial state variables
let tutorialInitialized = false;
let activeInterdependencies = [];
let currentInterdepIndex = 0;
let acknowledgedInterdeps = new Set();

function setStatus(message, state = "ready") {
    elements.status.textContent = message;
    elements.status.dataset.state = state;
}

function updateEdgeButton() {
    if (nodeSelectionOrder.length === 2) {
        const source = nodeSelectionOrder[0].data("modelId");
        const target = nodeSelectionOrder[1].data("modelId");
        elements.addEdge.textContent = `Connect ${source} → ${target}`;
    } else {
        elements.addEdge.textContent = "Connect selected nodes";
    }
}

function validateModel(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The JSON root must be an object.");
    const graph = value.GraphData;
    if (!graph || typeof graph !== "object" || Array.isArray(graph)) throw new Error("The JSON must contain a GraphData object.");
    if (!graph.Nodes || typeof graph.Nodes !== "object" || Array.isArray(graph.Nodes)) throw new Error("GraphData.Nodes must be an object keyed by node ID.");
    if (!Array.isArray(graph.Edges)) throw new Error("GraphData.Edges must be an array.");
    if (!graph.Agents || typeof graph.Agents !== "object" || Array.isArray(graph.Agents)) throw new Error("GraphData.Agents must be an object keyed by agent ID.");

    const isVersioned = Object.hasOwn(value, "ModelFormatVersion");
    if (isVersioned && value.ModelFormatVersion !== 2) {
        throw new Error(`Unsupported ModelFormatVersion "${value.ModelFormatVersion}".`);
    }

    const nodeIds = new Set(Object.keys(graph.Nodes));
    const getFunctionNode = (nodeId, role, agentName) => {
        const node = graph.Nodes[nodeId];
        if (!nodeIds.has(nodeId) || !node || typeof node !== "object" || Array.isArray(node)) {
            throw new Error(`Agent "${agentName}" has an unknown node in ${role}: "${nodeId}".`);
        }
        if (!isWorkFunction(node)) {
            throw new Error(`Agent "${agentName}" has a non-function node in ${role}: "${nodeId}".`);
        }
        return node;
    };
    const ensureFunctionUserData = (nodeId, node) => {
        if (node.UserData == null) node.UserData = {};
        if (typeof node.UserData !== "object" || Array.isArray(node.UserData)) {
            throw new Error(`Function "${nodeId}" UserData must be an object.`);
        }
        return node.UserData;
    };
    const addUnique = (array, value) => {
        if (!array.includes(value)) array.push(value);
    };

    for (const [index, edge] of graph.Edges.entries()) {
        if (!edge || typeof edge !== "object" || Array.isArray(edge)) throw new Error(`Edge ${index + 1} must be an object.`);
        if (!nodeIds.has(edge.Source) || !nodeIds.has(edge.Target)) throw new Error(`Edge ${index + 1} references a node that does not exist.`);
    }

    if (isVersioned) {
        for (const [agentId, agent] of Object.entries(graph.Agents)) {
            if (!agent || typeof agent !== "object" || Array.isArray(agent)) {
                throw new Error(`Agent registry entry "${agentId}" must be an empty object.`);
            }
            if (Object.keys(agent).length) {
                throw new Error(`Agent registry entry "${agentId}" must not contain properties.`);
            }
        }
    } else {
        const legacyMemberships = [];
        for (const [agentId, agent] of Object.entries(graph.Agents)) {
            if (!agent || typeof agent !== "object" || Array.isArray(agent)) throw new Error(`Agent "${agentId}" must be an object.`);
            if (!Array.isArray(agent.Authority)) throw new Error(`Agent "${agentId}" must have an Authority array.`);
            const competency = Object.hasOwn(agent, "Competency") ? agent.Competency : agent.Authority;
            if (!Array.isArray(competency)) throw new Error(`Agent "${agentId}" must have a Competency array.`);
            agent.Authority.forEach((nodeId) => getFunctionNode(nodeId, "Authority", agentId));
            competency.forEach((nodeId) => getFunctionNode(nodeId, "Competency", agentId));
            legacyMemberships.push({ agentId, authority: agent.Authority, competency });
        }

        for (const [nodeId, node] of Object.entries(graph.Nodes)) {
            if (node && typeof node === "object" && !Array.isArray(node) && isWorkFunction(node)) {
                const userData = ensureFunctionUserData(nodeId, node);
                for (const role of ["Competency", "Authority"]) {
                    if (Object.hasOwn(userData, role) && !Array.isArray(userData[role])) {
                        throw new Error(`Function "${nodeId}" UserData.${role} must be an array of agent IDs.`);
                    }
                    userData[role] = Array.isArray(userData[role]) ? [...userData[role]] : [];
                }
            }
        }
        for (const { agentId, authority, competency } of legacyMemberships) {
            authority.forEach((nodeId) => addUnique(graph.Nodes[nodeId].UserData.Authority, agentId));
            competency.forEach((nodeId) => addUnique(graph.Nodes[nodeId].UserData.Competency, agentId));
        }
        for (const [nodeId, node] of Object.entries(graph.Nodes)) {
            const capableAgents = node?.UserData?.CapableAgents;
            if (capableAgents != null) {
                if (!Array.isArray(capableAgents)) throw new Error(`Node "${nodeId}" UserData.CapableAgents must be an array of agent IDs.`);
                if (!node || !isWorkFunction(node)) {
                    if (capableAgents.length) throw new Error(`Node "${nodeId}" cannot have competency memberships because it is not a function.`);
                }
                for (const agentId of capableAgents) {
                    if (typeof agentId !== "string" || !Object.hasOwn(graph.Agents, agentId)) {
                        throw new Error(`Node "${nodeId}" lists an unknown agent in UserData.CapableAgents: "${String(agentId)}".`);
                    }
                    addUnique(graph.Nodes[nodeId].UserData.Competency, agentId);
                }
            }
            if (node?.UserData && typeof node.UserData === "object" && !Array.isArray(node.UserData)) {
                delete node.UserData.CapableAgents;
            }
        }
        graph.Agents = Object.fromEntries(Object.keys(graph.Agents).map((agentId) => [agentId, {}]));
        value.ModelFormatVersion = 2;
    }

    for (const [nodeId, node] of Object.entries(graph.Nodes)) {
        if (!node || typeof node !== "object" || Array.isArray(node)) {
            throw new Error(`Node "${nodeId}" must be an object.`);
        }
        if (isVersioned && node.UserData && typeof node.UserData === "object" &&
            !Array.isArray(node.UserData) && Object.hasOwn(node.UserData, "CapableAgents")) {
            throw new Error(`Node "${nodeId}" uses legacy UserData.CapableAgents; remove it from this version 2 model.`);
        }
        if (isWorkFunction(node)) {
            const userData = ensureFunctionUserData(nodeId, node);
            for (const role of ["Competency", "Authority"]) {
                if (!Object.hasOwn(userData, role)) userData[role] = [];
                if (!Array.isArray(userData[role])) throw new Error(`Function "${nodeId}" UserData.${role} must be an array of agent IDs.`);
                const orderedMembers = [];
                for (const agentId of userData[role]) {
                    if (typeof agentId !== "string" || !Object.hasOwn(graph.Agents, agentId)) {
                        throw new Error(`Function "${nodeId}" lists an unknown agent in UserData.${role}: "${String(agentId)}".`);
                    }
                    addUnique(orderedMembers, agentId);
                }
                userData[role] = orderedMembers;
            }
        } else if (node.UserData && typeof node.UserData === "object" && !Array.isArray(node.UserData)) {
            for (const role of ["Competency", "Authority"]) {
                if (Array.isArray(node.UserData[role]) && node.UserData[role].length) {
                    throw new Error(`Node "${nodeId}" cannot have ${role} memberships because it is not a function.`);
                }
                delete node.UserData[role];
            }
        }

        // NodeTypes is the multi-valued macrocognitive classification. The old
        // scalar NodeType field remains accepted so previously saved models load.
        const nodeTypes = node?.UserData?.NodeTypes;
        if (nodeTypes != null) {
            if (!Array.isArray(nodeTypes)) throw new Error(`Node "${nodeId}" UserData.NodeTypes must be an array of strings.`);
            for (const nodeType of nodeTypes) {
                if (typeof nodeType !== "string" || !nodeType.trim()) {
                    throw new Error(`Node "${nodeId}" UserData.NodeTypes entries must be non-empty strings.`);
                }
            }
        }
        const legacyNodeType = node?.UserData?.NodeType;
        if (legacyNodeType != null && typeof legacyNodeType !== "string") {
            throw new Error(`Node "${nodeId}" legacy UserData.NodeType must be a string.`);
        }
    }
    return value;
}

function isWorkFunction(node) {
    return node.Type === "DistributedWorkFunction" || node.Type === "SynchronyFunction";
}

function syncEditor() {
    elements.jsonEditor.value = JSON.stringify(model, null, 2);
}

function openValueDialog({ title, label, value, help, min, max, step, required, inputType = "number", save }) {
    elements.valueDialogTitle.textContent = title;
    elements.valueLabel.textContent = label;
    elements.valueInput.type = inputType;
    elements.valueInput.value = value == null ? "" : String(value);
    elements.valueInput.required = required !== false;

    // Numeric constraints should not linger when the dialog switches to a text field.
    if (inputType === "number") {
        if (min == null) elements.valueInput.removeAttribute("min");
        else elements.valueInput.min = min;
        if (max == null) elements.valueInput.removeAttribute("max");
        else elements.valueInput.max = max;
        if (step == null) elements.valueInput.removeAttribute("step");
        else elements.valueInput.step = step;
    } else {
        elements.valueInput.removeAttribute("min");
        elements.valueInput.removeAttribute("max");
        elements.valueInput.removeAttribute("step");
    }

    elements.valueHelp.textContent = help || "";
    saveDialogValue = save;
    // Reuse the same open dialog for sequential prompts (function name -> resource name).
    if (!elements.valueDialog.open) elements.valueDialog.showModal();
    elements.valueInput.focus();
    elements.valueInput.select();
}

function editQos(edgeIndex) {
    const edge = model.GraphData.Edges[edgeIndex];
    const qos = edge.UserData?.QOS;
    openValueDialog({
        title: `Edit QoS: ${edge.Source} → ${edge.Target}`, label: "QoS", value: qos,
        help: "Leave blank or enter a 32-bit integer.", min: String(-(2 ** 31)), max: String(2 ** 31 - 1), step: "1", required: false,
        save(value) {
            const trimmed = value.trim();
            if (trimmed && (!/^-?\d+$/.test(trimmed) || Number(trimmed) < -(2 ** 31) || Number(trimmed) > 2 ** 31 - 1)) throw new Error("QoS must be blank or a 32-bit integer.");
            if (!edge.UserData || typeof edge.UserData !== "object" || Array.isArray(edge.UserData)) edge.UserData = {};
            edge.UserData.QOS = typeof qos === "number" && trimmed ? Number(trimmed) : trimmed;
            syncEditor();
            setStatus(`Updated QoS for ${edge.Source} → ${edge.Target}`);
        }
    });
}

function refreshSelection() {
    if (!cy) return;
    const selected = cy.$(":selected");
    if (selected.length === 0) {
        elements.selection.textContent = "Select a node, edge, or agent in the graph.";
        return;
    }
    elements.selection.textContent = selected.map((element) => {
        if (element.isEdge() && element.data("kind") === "role-membership") {
            return `${element.data("roleLayer")} membership: ${element.data("modelId")} — ${element.data("agentId")}`;
        }
        if (element.isEdge()) return `${element.data("sourceModelId")} → ${element.data("targetModelId")}`;
        return element.data("modelId") || element.data("agentName");
    }).join(", ");
}

function captureCurrentGraphViewState() {
    if (!cy) return;

    // renderedLayeredView describes the graph that currently exists in Cytoscape.
    // This matters when renderGraph() is called immediately after switching views.
    const viewKey = renderedLayeredView ? "layered" : "standard";
    const positionMap = getPositionMap(viewKey);

    // Avoid selector ambiguity: only persist actual model nodes, not agents,
    // layer backgrounds, or invisible placeholders.
    cy.nodes().forEach((node) => {
        const modelId = node.data("modelId");
        if (modelId && !node.removed()) {
            const p = node.position();
            if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
                positionMap.set(modelId, { x: p.x, y: p.y });
            }
        }
    });

    savedGraphViewports[viewKey] = {
        pan: { x: cy.pan("x"), y: cy.pan("y") },
        zoom: cy.zoom()
    };
    persistNodePositionsToModel();
    persistLayout();
    syncEditor();
}

function closeNodeContextMenu() {
    const menu = elements.nodeContextMenu;
    if (menu) menu.hidden = true;
    currentNodeForMenu = null;
}

function populateDatalist(listElement, values) {
    if (!listElement) return;
    listElement.replaceChildren();
    [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))
        .forEach((value) => {
            const option = document.createElement("option");
            option.value = value;
            listElement.appendChild(option);
        });
}

function populateModelElementTypeOptions() {
    const select = elements.modelElementTypeInput;
    if (!select) return;

    select.replaceChildren();
    JSAT_LAYER_DEFINITIONS.forEach((layer) => {
        const option = document.createElement("option");
        option.value = layer.key;
        option.textContent = layer.label;
        select.appendChild(option);
    });
}

function getCoordinationResourceIds() {
    const ids = new Set();
    const graph = model?.GraphData;
    if (!graph) return ids;

    (graph.Edges || []).forEach((edge) => {
        const source = graph.Nodes?.[edge.Source];
        const target = graph.Nodes?.[edge.Target];
        if (source?.Type === "SynchronyFunction" && target?.Type === "BaseEnvironmentResource") {
            ids.add(edge.Target);
        }
        if (target?.Type === "SynchronyFunction" && source?.Type === "BaseEnvironmentResource") {
            ids.add(edge.Source);
        }
    });
    return ids;
}

function inferJSATLayerKey(nodeId, node, coordinationResources = getCoordinationResourceIds()) {
    const explicitLayer = node?.UserData?.JSATLayer;
    if (JSAT_LAYER_BY_KEY.has(explicitLayer)) return explicitLayer;

    if (node?.Type === "SynchronyFunction") return "synchrony";
    if (node?.Type === "BaseEnvironmentResource") {
        return coordinationResources.has(nodeId) ? "coordination-grounding" : "taskwork-resources";
    }
    return isWorkFunction(node) ? "distributed-work" : "taskwork-resources";
}

function getNodeMacrocognitiveTypes(node) {
    const userData = node?.UserData || {};
    const source = Array.isArray(userData.NodeTypes)
        ? userData.NodeTypes
        : (typeof userData.NodeType === "string" ? [userData.NodeType] : []);
    const seen = new Set();
    const types = [];
    source.forEach((raw) => {
        if (typeof raw !== "string") return;
        const value = raw.trim().replace(/\s+/g, " ");
        const key = value.toLocaleLowerCase();
        if (!value || seen.has(key)) return;
        seen.add(key);
        types.push(value);
    });
    return types;
}

function getMacrocognitiveNodeTypes() {
    const values = new Map();
    Object.values(model?.GraphData?.Nodes || {}).forEach((node) => {
        if (!isWorkFunction(node)) return;
        getNodeMacrocognitiveTypes(node).forEach((value) => {
            const key = value.toLocaleLowerCase();
            if (!values.has(key)) values.set(key, value);
        });
    });
    return [...values.values()];
}

const FUNCTION_TYPE_COLOR_PALETTE = [
    "#287f8c", "#8064a2", "#b18a37", "#28784e", "#c06f36", "#4e78a8",
    "#a45d87", "#4e8b88", "#8b724c", "#687b39", "#a35f4a", "#5967a8",
    "#3980a2", "#9a6b35", "#6d8d72", "#a45665"
];
const NAMED_FUNCTION_TYPE_COLORS = new Map([
    ["diagnosis", "#c94f4f"],
    ["sensemaking", "#287f8c"],
    ["monitoring", "#8064a2"],
    ["planning", "#b18a37"],
    ["communication", "#28784e"],
    ["coordination", "#c06f36"]
]);

function getFunctionTypeColor(type) {
    const key = String(type || "").trim().toLocaleLowerCase();
    if (NAMED_FUNCTION_TYPE_COLORS.has(key)) return NAMED_FUNCTION_TYPE_COLORS.get(key);
    // Stable FNV-1a hash: a user-defined type keeps its color between edits,
    // reloads, and different selections in the grouping picker.
    let hash = 2166136261;
    for (let index = 0; index < key.length; index += 1) {
        hash ^= key.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return FUNCTION_TYPE_COLOR_PALETTE[(hash >>> 0) % FUNCTION_TYPE_COLOR_PALETTE.length];
}

function hexToRgba(hex, alpha = 0.07) {
    const value = String(hex).replace("#", "");
    const normalized = value.length === 3 ? value.split("").map((c) => c + c).join("") : value;
    const number = Number.parseInt(normalized, 16);
    if (!Number.isFinite(number)) return `rgba(23, 107, 90, ${alpha})`;
    const red = (number >> 16) & 255;
    const green = (number >> 8) & 255;
    const blue = number & 255;
    return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function renderNodeTypeChips() {
    const container = elements.nodeTypeChips;
    if (!container) return;
    container.replaceChildren();

    [...selectedNodeTypesInMenu].forEach((type) => {
        const chip = document.createElement("span");
        chip.className = "node-type-chip";
        chip.style.setProperty("--node-type-color", getFunctionTypeColor(type));

        const text = document.createElement("span");
        text.textContent = type;
        chip.appendChild(text);

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "node-type-chip-remove";
        remove.textContent = "×";
        remove.title = `Remove ${type}`;
        remove.setAttribute("aria-label", `Remove macrocognitive type ${type}`);
        remove.dataset.removeNodeType = type;
        chip.appendChild(remove);
        container.appendChild(chip);
    });
}

function addNodeTypeFromInput() {
    const input = elements.nodeTypeInput;
    if (!input) return;
    const rawValue = input.value.trim().replace(/\s+/g, " ");
    if (!rawValue) return;

    const existing = getMacrocognitiveNodeTypes().find((value) =>
        value.toLocaleLowerCase() === rawValue.toLocaleLowerCase()
    );
    const canonical = existing || rawValue;
    const alreadySelected = [...selectedNodeTypesInMenu].some((value) =>
        value.toLocaleLowerCase() === canonical.toLocaleLowerCase()
    );
    if (!alreadySelected) selectedNodeTypesInMenu.add(canonical);
    input.value = "";
    renderNodeTypeChips();
    input.focus();
}

function updateMacrocognitiveFieldVisibility() {
    const selectedLayerKey = elements.modelElementTypeInput?.value || "";
    const isFunction = isFunctionLayerKey(selectedLayerKey);
    if (elements.nodeMacroTypesField) elements.nodeMacroTypesField.hidden = !isFunction;
    if (!isFunction) selectedNodeTypesInMenu.clear();
    renderNodeTypeChips();
}

function updateFunctionGroupPickerSummary() {
    const summary = elements.groupByFunctionSummary;
    if (!summary) return;
    const selected = [...selectedFunctionTypes];
    if (selected.length === 0) summary.textContent = "Off";
    else if (selected.length === 1) summary.textContent = selected[0];
    else summary.textContent = `${selected.length} types selected`;
    summary.title = selected.length ? selected.join(", ") : "Function grouping is off";
}

function refreshFunctionGroupOptions() {
    const container = elements.groupByFunctionTypeOptions;
    if (!container) return;

    const values = getMacrocognitiveNodeTypes().sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: "base" })
    );
    const selectedKeys = new Set([...selectedFunctionTypes].map((value) => value.toLocaleLowerCase()));
    selectedFunctionTypes = new Set(values.filter((value) => selectedKeys.has(value.toLocaleLowerCase())));

    container.replaceChildren();
    if (values.length === 0) {
        const empty = document.createElement("p");
        empty.className = "function-group-empty";
        empty.textContent = "Add macrocognitive types to function nodes to group them here.";
        container.appendChild(empty);
    } else {
        values.forEach((value) => {
            const row = document.createElement("label");
            row.className = "function-group-option";

            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.value = value;
            checkbox.dataset.functionType = value;
            checkbox.checked = [...selectedFunctionTypes].some((selected) =>
                selected.toLocaleLowerCase() === value.toLocaleLowerCase()
            );

            const swatch = document.createElement("span");
            swatch.className = "function-group-swatch";
            swatch.style.backgroundColor = getFunctionTypeColor(value);

            const name = document.createElement("span");
            name.className = "function-group-option-name";
            name.textContent = value;

            row.append(checkbox, swatch, name);
            container.appendChild(row);
        });
    }

    updateFunctionGroupPickerSummary();
    scheduleFunctionGroupOverlayUpdate();
}

function getAgentNamesForNode(nodeId, roleLayer) {
    const members = model?.GraphData?.Nodes?.[nodeId]?.UserData?.[roleLayer];
    return Array.isArray(members) ? members : [];
}

function getAssignedAgentNames(nodeId) {
    return getAgentNamesForNode(nodeId, "Authority");
}

function isFunctionLayerKey(layerKey) {
    const layer = JSAT_LAYER_BY_KEY.get(layerKey);
    return Boolean(layer && (layer.modelType === "DistributedWorkFunction" || layer.modelType === "SynchronyFunction"));
}

function populateAgentRoleControls(nodeId, node) {
    const section = elements.agentRolesSection;
    const list = elements.agentRolesList;
    const empty = elements.agentRolesEmpty;
    if (!section || !list || !empty) return;

    const selectedLayerKey = elements.modelElementTypeInput?.value || inferJSATLayerKey(nodeId, node);
    const shouldShow = isFunctionLayerKey(selectedLayerKey);
    section.hidden = !shouldShow;
    list.replaceChildren();
    empty.hidden = true;
    if (!shouldShow) return;

    const agents = Object.keys(model?.GraphData?.Agents || {});
    if (agents.length === 0) {
        empty.textContent = 'No agents exist yet. Use “Add agent” in the toolbar to create one.';
        empty.hidden = false;
        return;
    }

    const capable = new Set(getAgentNamesForNode(nodeId, "Competency"));
    const assigned = new Set(getAssignedAgentNames(nodeId));

    agents.forEach((agentName) => {
        const row = document.createElement('div');
        row.className = 'agent-role-row';

        const name = document.createElement('span');
        name.className = 'agent-role-name';
        name.textContent = agentName;
        name.title = agentName;
        row.appendChild(name);

        const capableLabel = document.createElement('label');
        capableLabel.className = 'agent-role-check';
        const capableInput = document.createElement('input');
        capableInput.type = 'checkbox';
        capableInput.dataset.agentRole = 'capable';
        capableInput.dataset.agentName = agentName;
        capableInput.checked = capable.has(agentName);
        capableLabel.append(capableInput, document.createTextNode(' Competency'));
        row.appendChild(capableLabel);

        const assignedLabel = document.createElement('label');
        assignedLabel.className = 'agent-role-check';
        const assignedInput = document.createElement('input');
        assignedInput.type = 'checkbox';
        assignedInput.dataset.agentRole = 'assigned';
        assignedInput.dataset.agentName = agentName;
        assignedInput.checked = assigned.has(agentName);
        assignedLabel.append(assignedInput, document.createTextNode(' Authority'));
        row.appendChild(assignedLabel);

        list.appendChild(row);
    });
}

function readAgentRolesFromMenu() {
    const capableAgents = new Set();
    const assignedAgents = new Set();
    elements.agentRolesList?.querySelectorAll('.agent-role-row').forEach((row) => {
        const capable = row.querySelector('input[data-agent-role="capable"]');
        const assigned = row.querySelector('input[data-agent-role="assigned"]');
        const agentName = capable?.dataset.agentName || assigned?.dataset.agentName;
        if (!agentName) return;
        if (capable?.checked) capableAgents.add(agentName);
        if (assigned?.checked) assignedAgents.add(agentName);
    });
    return { capableAgents: [...capableAgents], assignedAgents: [...assignedAgents] };
}

function retainRoleMemberOrder(currentMembers, selectedMembers) {
    const selected = new Set(selectedMembers);
    const ordered = (Array.isArray(currentMembers) ? currentMembers : [])
        .filter((agentId) => selected.has(agentId));
    selectedMembers.forEach((agentId) => {
        if (!ordered.includes(agentId)) ordered.push(agentId);
    });
    return ordered;
}

function positionNodeContextMenu(node) {
    const menu = elements.nodeContextMenu;
    const graphRect = elements.canvas.getBoundingClientRect();

    // renderedBoundingBox is in Cytoscape viewport pixels. The popup is fixed
    // to the browser viewport, so offset by the graph element's viewport origin.
    const nodeBox = node.renderedBoundingBox();
    const nodeRight = graphRect.left + nodeBox.x2;
    const nodeLeft = graphRect.left + nodeBox.x1;
    const nodeCenterY = graphRect.top + ((nodeBox.y1 + nodeBox.y2) / 2);

    menu.style.left = "0px";
    menu.style.top = "0px";
    menu.hidden = false;

    const menuRect = menu.getBoundingClientRect();
    const menuWidth = menuRect.width || 320;
    const menuHeight = menuRect.height || 360;
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
    const margin = 10;
    const gap = 14;

    // Keep the editor beside the clicked node. Flip sides only when needed.
    let left = nodeRight + gap;
    if (left + menuWidth > viewportWidth - margin) {
        left = nodeLeft - menuWidth - gap;
    }
    left = Math.max(margin, Math.min(left, viewportWidth - menuWidth - margin));

    let top = nodeCenterY - (menuHeight / 2);
    top = Math.max(margin, Math.min(top, viewportHeight - menuHeight - margin));

    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
}

function repositionCurrentNodeContextMenu() {
    if (!currentNodeForMenu || !cy || !elements.nodeContextMenu || elements.nodeContextMenu.hidden) return;
    const node = cy.nodes('[modelId]').filter((candidate) => candidate.data('modelId') === currentNodeForMenu);
    if (node.length) positionNodeContextMenu(node);
}

function openNodeContextMenu(event) {
    const node = event?.target;
    if (!node || typeof node.isNode !== "function" || !node.isNode()) {
        closeNodeContextMenu();
        return;
    }

    const modelId = node.data("modelId");
    const modelNode = model?.GraphData?.Nodes?.[modelId];
    if (!modelId || !modelNode) {
        // Agent containers, layer backgrounds, placeholders, and overlays are not model nodes.
        closeNodeContextMenu();
        return;
    }

    if (!elements.nodeContextMenu || !elements.nodeNameInput || !elements.modelElementTypeInput ||
        !elements.nodeTypeInput || !elements.nodeDurationInput || !elements.nodeTypesList) {
        setStatus("The node editor markup is incomplete. Check index.html.", "error");
        return;
    }

    event.originalEvent?.preventDefault?.();
    currentNodeForMenu = modelId;

    elements.nodeNameInput.value = modelNode.UserData?.FullName ?? modelId;
    populateModelElementTypeOptions();
    elements.modelElementTypeInput.value = inferJSATLayerKey(modelId, modelNode);
    selectedNodeTypesInMenu = new Set(getNodeMacrocognitiveTypes(modelNode));
    elements.nodeTypeInput.value = "";
    elements.nodeDurationInput.value = modelNode.UserData?.Duration ?? 0;

    populateDatalist(elements.nodeTypesList, getMacrocognitiveNodeTypes());
    updateMacrocognitiveFieldVisibility();
    renderNodeTypeChips();
    populateAgentRoleControls(modelId, modelNode);

    positionNodeContextMenu(node);
    elements.nodeNameInput.focus({ preventScroll: true });
}

let functionGroupOverlayFrame = null;
function scheduleFunctionGroupOverlayUpdate() {
    if (functionGroupOverlayFrame !== null) return;
    functionGroupOverlayFrame = requestAnimationFrame(() => {
        functionGroupOverlayFrame = null;
        updateFunctionGroupOverlay();
    });
}

function updateFunctionGroupOverlay() {
    const overlay = elements.functionGroupOverlay;
    const labelOverlay = elements.functionGroupLabelOverlay;
    const clearOverlays = () => {
        if (overlay) {
            overlay.replaceChildren();
            overlay.hidden = true;
        }
        if (labelOverlay) {
            labelOverlay.replaceChildren();
            labelOverlay.hidden = true;
        }
    };

    if (!overlay || !labelOverlay || !cy || !elements.graphStage || !elements.canvas || selectedFunctionTypes.size === 0) {
        clearOverlays();
        return;
    }

    overlay.replaceChildren();
    labelOverlay.replaceChildren();
    if (cy.nodes("[modelId]").length > 900) {
        overlay.hidden = true;
        labelOverlay.hidden = true;
        return;
    }
    overlay.hidden = false;
    labelOverlay.hidden = false;

    const selectedTypes = [...selectedFunctionTypes].sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: "base" })
    );
    const stageRect = elements.graphStage.getBoundingClientRect();
    const graphRect = elements.canvas.getBoundingClientRect();
    const graphOriginX = graphRect.left + elements.canvas.clientLeft - stageRect.left;
    const graphOriginY = graphRect.top + elements.canvas.clientTop - stageRect.top;
    const graphWidth = elements.canvas.clientWidth;
    const graphHeight = elements.canvas.clientHeight;
    const graphNodes = cy.nodes("[modelId]");
    const membershipByNode = new Map();

    // Draw the softly tinted group enclosures behind the graph canvas, while
    // placing their name tags in a separate layer above it.
    selectedTypes.forEach((type, groupIndex) => {
        const matchingNodes = graphNodes.filter((node) => {
            if (node.data("kind") !== "work-function") return false;
            const types = Array.isArray(node.data("nodeTypes")) ? node.data("nodeTypes") : [];
            const matches = types.some((candidate) =>
                String(candidate).toLocaleLowerCase() === type.toLocaleLowerCase()
            );
            if (matches) {
                // If a node belongs to any selected grouping, retain all its
                // macro types so multi-type nodes receive a segmented ring.
                const previous = membershipByNode.get(node.id()) || new Set();
                types.forEach((candidateType) => previous.add(candidateType));
                membershipByNode.set(node.id(), previous);
            }
            return matches;
        });
        if (matchingNodes.length === 0) return;

        const boxes = matchingNodes.map((node) => node.renderedBoundingBox({
            includeLabels: false,
            includeOverlays: false,
            includeUnderlays: false
        }));
        const minX = Math.min(...boxes.map((box) => box.x1));
        const minY = Math.min(...boxes.map((box) => box.y1));
        const maxX = Math.max(...boxes.map((box) => box.x2));
        const maxY = Math.max(...boxes.map((box) => box.y2));

        const paddingX = 30;
        const paddingY = 42;
        const rawLeft = minX - paddingX;
        const rawTop = minY - paddingY;
        const rawRight = maxX + paddingX;
        const rawBottom = maxY + paddingY;
        if (rawRight < 0 || rawBottom < 0 || rawLeft > graphWidth || rawTop > graphHeight) return;

        const left = Math.max(4, rawLeft);
        const top = Math.max(4, rawTop);
        const right = Math.min(graphWidth - 4, rawRight);
        const bottom = Math.min(graphHeight - 4, rawBottom);
        const color = getFunctionTypeColor(type);

        const box = document.createElement("div");
        box.className = "function-group-box";
        box.style.left = `${graphOriginX + left}px`;
        box.style.top = `${graphOriginY + top}px`;
        box.style.width = `${Math.max(24, right - left)}px`;
        box.style.height = `${Math.max(24, bottom - top)}px`;
        box.style.borderColor = hexToRgba(color, 0.58);
        box.style.backgroundColor = hexToRgba(color, 0.022);
        box.style.setProperty("--function-group-color", color);
        overlay.appendChild(box);

        const label = document.createElement("span");
        label.className = "function-group-label";
        label.textContent = type;
        label.style.left = `${graphOriginX + left + 12}px`;
        label.style.top = `${graphOriginY + top + 8 + (groupIndex * 16)}px`;
        label.style.borderColor = hexToRgba(color, 0.70);
        label.style.color = color;
        labelOverlay.appendChild(label);
    });

    // Put subtle segmented rings just outside node bodies. Because the ring
    // layer is behind Cytoscape, the node fill and its label remain in front.
    graphNodes.forEach((node) => {
        if (node.data("kind") !== "work-function") return;
        const matchingTypes = [...(membershipByNode.get(node.id()) || new Set())];
        if (matchingTypes.length === 0) return;

        const bounds = node.renderedBoundingBox({
            includeLabels: false,
            includeOverlays: false,
            includeUnderlays: false
        });
        if (bounds.x2 < 0 || bounds.y2 < 0 || bounds.x1 > graphWidth || bounds.y1 > graphHeight) return;

        const colors = matchingTypes.map((type) => getFunctionTypeColor(type));
        const arcSize = 360 / colors.length;
        const separator = Math.min(2, arcSize / 8);
        const stops = [];
        colors.forEach((color, index) => {
            const start = index * arcSize;
            const end = (index + 1) * arcSize;
            stops.push(`${hexToRgba(color, 0.62)} ${start}deg ${Math.max(start, end - separator)}deg`);
            if (index < colors.length - 1) {
                stops.push(`rgba(251, 252, 249, 0.72) ${Math.max(start, end - separator)}deg ${end}deg`);
            }
        });

        const ringPadding = 6;
        const ringLeft = Math.max(0, bounds.x1 - ringPadding);
        const ringTop = Math.max(0, bounds.y1 - ringPadding);
        const ringRight = Math.min(graphWidth, bounds.x2 + ringPadding);
        const ringBottom = Math.min(graphHeight, bounds.y2 + ringPadding);
        const highlight = document.createElement("div");
        highlight.className = "function-node-type-highlight";
        highlight.style.left = `${graphOriginX + ringLeft}px`;
        highlight.style.top = `${graphOriginY + ringTop}px`;
        highlight.style.width = `${Math.max(8, ringRight - ringLeft)}px`;
        highlight.style.height = `${Math.max(8, ringBottom - ringTop)}px`;
        highlight.style.borderRadius = node.data("kind") === "resource" ? "50%" : "10px";
        highlight.style.background = `linear-gradient(transparent, transparent) padding-box, conic-gradient(${stops.join(",")}) border-box`;
        highlight.title = matchingTypes.join(" · ");
        highlight.setAttribute("aria-label", `Macrocognitive function types: ${matchingTypes.join(", ")}`);
        overlay.appendChild(highlight);
    });
}

let roleMismatchOverlayFrame = null;
function scheduleRoleMismatchOverlayUpdate() {
    if (roleMismatchOverlayFrame !== null) return;
    roleMismatchOverlayFrame = requestAnimationFrame(() => {
        roleMismatchOverlayFrame = null;
        updateRoleMismatchOverlay();
    });
}

function updateRoleMismatchOverlay() {
    const layer = elements.roleMismatchOverlay;
    if (!layer) return;
    layer.replaceChildren();
    if (editableRoleLayer !== "authority" || !cy || !elements.graphStage || !elements.canvas) return;
    if (cy.nodes("[modelId]").length > 900) return;

    const stageRect = elements.graphStage.getBoundingClientRect();
    const graphRect = elements.canvas.getBoundingClientRect();
    const graphOriginX = graphRect.left + elements.canvas.clientLeft - stageRect.left;
    const graphOriginY = graphRect.top + elements.canvas.clientTop - stageRect.top;
    const graphWidth = elements.canvas.clientWidth;
    const graphHeight = elements.canvas.clientHeight;

    cy.nodes('[modelId]').forEach((node) => {
        if (node.data('kind') !== 'work-function') return;
        const competencyAgents = node.data('competencyAgents') || [];
        const authorityAgents = node.data('authorityAgents') || [];
        const missingCompetency = authorityAgents.filter((agentName) => !competencyAgents.includes(agentName));
        if (!missingCompetency.length) return;

        const box = node.renderedBoundingBox();
        if (box.x2 < 0 || box.y2 < 0 || box.x1 > graphWidth || box.y1 > graphHeight) return;

        const badgeLeft = graphOriginX + Math.min(graphWidth - 4, box.x2 - 2);
        const warning = document.createElement('span');
        warning.className = 'role-mismatch-badge';
        warning.textContent = '!';
        warning.title = `Authority without competency: ${missingCompetency.join(', ')}`;
        warning.setAttribute('aria-label', warning.title);
        warning.style.left = `${badgeLeft - 8}px`;
        warning.style.top = `${graphOriginY + Math.max(5, box.y1 + 8)}px`;
        layer.appendChild(warning);
    });
}

// Register this once, rather than adding another window listener every time
// Cytoscape is rebuilt when the view or grouping selection changes.
window.addEventListener("resize", () => {
    scheduleFunctionGroupOverlayUpdate();
    scheduleRoleMismatchOverlayUpdate();
    repositionCurrentNodeContextMenu();
}, { passive: true });

function renderGraph() {
    // Save the current view before destroying/rebuilding Cytoscape.
    if (cy) {
        captureCurrentGraphViewState();
        closeNodeContextMenu();
        cy.destroy();
        cy = null;
        dragAndDrop = null;
    }

    const viewKey = isLayeredView ? "layered" : "standard";
    const activePositionMap = getPositionMap(viewKey);
    const activeViewport = savedGraphViewports[viewKey];
    const shouldFitInitialView = !hasRenderedView[viewKey] && !activeViewport;
    const graph = model.GraphData;
    const nodeIds = new Map(Object.keys(graph.Nodes).map((id, index) => [id, `model-node-${index}`]));
    const agentIds = new Map(Object.keys(graph.Agents).map((name, index) => [name, `model-agent-${index}`]));
    const nodes = [];

    const coordResources = getCoordinationResourceIds();

    // Work out compound-node ownership before creating agent nodes. A saved
    // layout can put an agent's functions anywhere on the canvas, so an
    // invisible placeholder at the old default x/y would become a stray child
    // and stretch the compound box across the empty space between them.
    const competencyAgentsByNode = new Map(Object.entries(graph.Nodes).map(([nodeId, node]) =>
        [nodeId, Array.isArray(node?.UserData?.Competency) ? node.UserData.Competency : []]
    ));
    const authorityAgentsByNode = new Map(Object.entries(graph.Nodes).map(([nodeId, node]) =>
        [nodeId, Array.isArray(node?.UserData?.Authority) ? node.UserData.Authority : []]
    ));
    const activeAgentsByNode = editableRoleLayer === "competency"
        ? competencyAgentsByNode
        : editableRoleLayer === "authority" ? authorityAgentsByNode : new Map();
    const ownerByNode = new Map([...activeAgentsByNode.entries()]
        .filter(([, names]) => names.length)
        .map(([nodeId, names]) => [nodeId, names[0]]));
    const agentsWithChildren = new Set(ownerByNode.values());

    const agentXOffsets = new Map();
    let currentX = 150;
    if (editableRoleLayer) {
        for (const [agentName] of Object.entries(graph.Agents)) {
            agentXOffsets.set(agentName, currentX);
            const layerClass = editableRoleLayer === "competency" ? "competency-agent" : "authority-agent";
            nodes.push({ data: { id: agentIds.get(agentName), agentName, label: agentName, kind: "agent" }, classes: `agent ${layerClass}` });
            // Empty agents still need an invisible child so Cytoscape can draw
            // their compound box. Populated agents must be sized exclusively
            // from their real function nodes, never from a fixed-position child.
            if (!agentsWithChildren.has(agentName)) {
                nodes.push({ data: { id: `agent-placeholder-${agentIds.get(agentName)}`, parent: agentIds.get(agentName), kind: "placeholder" }, position: { x: currentX, y: 100 }, classes: "placeholder" });
            }
            currentX += 320;
        }
    }

    if (isLayeredView) {
        const bgWidth = Math.max(1400, currentX + 300);
        const bgX = (bgWidth / 2) - 50;
        const jsatLayers = ["1. Synchrony Layer (Coordination)", "2. Coordination Grounding", "3. Distributed Work", "4. Taskwork Resources"];
        jsatLayers.forEach((name, i) => {
            nodes.push({ data: { id: `jsat-layer-${i}`, label: name, kind: "layer-bg", bgWidth: bgWidth }, position: { x: bgX, y: 100 + (i * 160) }, classes: "layer-bg", selectable: false, grabbable: false });
        });
    }

    const allocatedIndexByAgent = new Map();
    let layerCountsByAgent = {};
    let unallocatedIndex = 0;
    
    for (const [nodeId, node] of Object.entries(graph.Nodes)) {
        const parentAgent = ownerByNode.get(nodeId);
        const type = String(node.Type || "Unspecified");
        const classes = isWorkFunction(node) ? "work-function" : "resource";
        
        let position = activePositionMap.get(nodeId);
        let myAllocatedIdx = 0;
        let myUnallocatedIdx = 0;
        
        if (parentAgent) {
            myAllocatedIdx = allocatedIndexByAgent.get(parentAgent) || 0;
            allocatedIndexByAgent.set(parentAgent, myAllocatedIdx + 1);
        } else {
            myUnallocatedIdx = unallocatedIndex;
            unallocatedIndex++;
        }

        if (isLayeredView) {
            const layerKey = inferJSATLayerKey(nodeId, node, coordResources);
            const layer = JSAT_LAYER_BY_KEY.get(layerKey)?.index ?? 2;

            let xPos = currentX + (myUnallocatedIdx * 150);
            if (parentAgent) {
                if (!layerCountsByAgent[parentAgent]) layerCountsByAgent[parentAgent] = [0, 0, 0, 0];
                xPos = agentXOffsets.get(parentAgent) + (layerCountsByAgent[parentAgent][layer] * 120) - 60;
                layerCountsByAgent[parentAgent][layer]++;
            }

            if (!position) {
                position = { x: xPos, y: 100 + (layer * 160) };
            }
            activePositionMap.set(nodeId, { ...position });
        } else {
            if (!position) {
                if (parentAgent) {
                    position = { x: agentXOffsets.get(parentAgent) + (myAllocatedIdx % 2) * 130 - 60, y: 75 + Math.floor(myAllocatedIdx / 2) * 100 };
                } else {
                    position = { x: (myUnallocatedIdx % 5) * 180, y: 380 + Math.floor(myUnallocatedIdx / 5) * 130 };
                }
            }
            activePositionMap.set(nodeId, { ...position });
        }

        nodes.push({
            data: {
                id: nodeIds.get(nodeId),
                modelId: nodeId,
                label: node.UserData?.FullName || nodeId,
                type,
                nodeTypes: isWorkFunction(node) ? getNodeMacrocognitiveTypes(node) : [],
                competencyAgents: competencyAgentsByNode.get(nodeId) || [],
                authorityAgents: authorityAgentsByNode.get(nodeId) || [],
                assignedAgents: authorityAgentsByNode.get(nodeId) || [],
                kind: isWorkFunction(node) ? "work-function" : "resource",
                ...(parentAgent ? { parent: agentIds.get(parentAgent) } : {})
            },
            position, classes
        });
    }

    const edges = graph.Edges.map((edge, index) => ({
        data: { id: `model-edge-${index}`, modelIndex: index, source: nodeIds.get(edge.Source), target: nodeIds.get(edge.Target), sourceModelId: edge.Source, targetModelId: edge.Target }
    }));
    for (const [nodeId, node] of Object.entries(graph.Nodes)) {
        edges.push(...getRoleMembershipEdges(nodeId, node, nodeIds.get(nodeId), agentIds));
    }

    const graphElementCount = nodes.length + edges.length;
    const isLargeGraph = graphElementCount >= 750;
    const isVeryLargeGraph = graphElementCount >= 2000;

    cy = cytoscape({
        container: elements.canvas,
        elements: { nodes, edges },
        layout: { name: "preset", fit: false },
        minZoom: 0.15,
        maxZoom: 2.5,
        selectionType: "additive",
        hideEdgesOnViewport: isLargeGraph,
        hideLabelsOnViewport: isLargeGraph,
        textureOnViewport: isVeryLargeGraph,
        pixelRatio: isLargeGraph ? 1 : undefined,
        motionBlur: false,
        style: [
            { selector: "node", style: { "background-color": "#dce9e1", "border-color": "#8fa99a", "border-width": 1, color: "#20322c", label: "data(label)", "font-size": 11, "min-zoomed-font-size": isLargeGraph ? 7 : 9, "text-wrap": "wrap", "text-max-width": 120, "text-valign": "center", "text-halign": "center", width: 98, height: 42, "text-outline-color": "#f9fbf8", "text-outline-width": 1 } },
            { selector: "node.work-function", style: { "background-color": "#f7e3d6", "border-color": "#bd6b49", shape: "round-rectangle" } },
            { selector: "node.resource", style: { shape: "ellipse" } },
            { selector: "node.placeholder", style: { width: 1, height: 1, opacity: 0, "background-opacity": 0, "border-opacity": 0, label: "" } },
            { selector: "node.agent", style: { "background-color": "#edf3ec", "background-opacity": 0.78, "border-color": "#719c86", "border-style": "dashed", "border-width": 2, padding: 24, "text-valign": "top", "text-halign": "center", "font-size": 13, "font-weight": "bold", "text-margin-y": 9, "min-width": 150, "min-height": 90, shape: "round-rectangle" } },
            { selector: "node.agent.competency-agent", style: { "background-color": "#e9f1f8", "border-color": "#4c7e9a" } },
            { selector: "edge", style: { width: 1.5, "line-color": "#8da198", "target-arrow-color": "#8da198", "target-arrow-shape": "triangle", "curve-style": isLargeGraph ? "straight" : "bezier", "arrow-scale": 0.85 } },
            { selector: "edge.competency-membership", style: { width: 2, "line-color": "#285d78", "line-style": "dashed", "target-arrow-shape": "none", "curve-style": isLargeGraph ? "straight" : "bezier", "z-index": 5 } },
            { selector: "edge.authority-membership", style: { width: 2.5, "line-color": "#176b5a", "line-style": "dotted", "target-arrow-shape": "none", "curve-style": isLargeGraph ? "straight" : "bezier", "z-index": 6 } },
            { selector: "node:selected, edge:selected", style: { "border-color": "#c55636", "border-width": 3, "line-color": "#c55636" } },
            { selector: ".cdnd-drop-target", style: { "background-color": "#c7e5d1", "border-color": "#176b5a", "border-width": 4 } },
            { selector: '.dimmed', style: { 'opacity': 0.15 } },
            { selector: 'edge.highlight-interdependence', style: { 'line-color': '#e83e8c', 'target-arrow-color': '#e83e8c', 'width': 3.5, 'z-index': 10 } },
            { selector: 'node.highlight-betweenness', style: { 'background-color': '#ffc107', 'border-color': '#b38600', 'border-width': 4, 'z-index': 10 } },
            { selector: 'node.highlight-cycle', style: { 'border-color': '#28a745', 'border-width': 4, 'z-index': 10 } },
            { selector: 'edge.highlight-cycle', style: { 'line-color': '#28a745', 'target-arrow-color': '#28a745', 'width': 3.5, 'z-index': 10 } },
            { selector: ".layer-bg", style: { "shape": "round-rectangle", "background-color": "#f7f9f6", "background-opacity": 0.7, "border-width": 2, "border-color": "#d5ded8", "border-style": "dashed", "width": "data(bgWidth)", "height": 140, "label": "data(label)", "text-valign": "top", "text-halign": "left", "text-margin-x": 20, "text-margin-y": 20, "color": "#8fa99a", "font-size": 16, "font-weight": "bold", "text-transform": "uppercase", "z-index": -999, "events": "no" } }
        ]
    });

    if (activeViewport) {
        cy.viewport({ pan: activeViewport.pan, zoom: activeViewport.zoom });
    } else if (shouldFitInitialView) {
        cy.fit(cy.elements(), 38);
    }

    hasRenderedView[viewKey] = true;
    savedGraphViewports[viewKey] = {
        pan: { x: cy.pan("x"), y: cy.pan("y") },
        zoom: cy.zoom()
    };
    renderedLayeredView = isLayeredView;
    captureCurrentGraphViewState();

    // One right-click path only: model nodes open the HTML editor; all other
    // graph targets close it. No Cytoscape radial-menu extension is registered.
    cy.on("cxttap", (event) => {
        if (event.target !== cy && typeof event.target.isNode === "function" && event.target.isNode()) {
            openNodeContextMenu(event);
        } else {
            closeNodeContextMenu();
        }
    });

    // Ordinary graph interaction dismisses the editor. Right-click is handled
    // exclusively by cxttap above (not by the ordinary tap event).
    cy.on("tap dragstart pan zoom", closeNodeContextMenu);

    // Keep the visual macrocognitive grouping box attached to its member nodes
    // during drag, allocation changes, panning, zooming, and viewport resize.
    cy.on("position pan zoom resize", () => {
        scheduleFunctionGroupOverlayUpdate();
        scheduleRoleMismatchOverlayUpdate();
    });
    cy.on("drag", "node[modelId]", () => {
        scheduleFunctionGroupOverlayUpdate();
        scheduleRoleMismatchOverlayUpdate();
    });
    updateFunctionGroupOverlay();
    updateRoleMismatchOverlay();

    // The extension's default outThreshold is a fixed geometric distance from
    // the compound boundary. That prevents a user from freely repositioning a
    // function while it remains assigned to an agent. Keep its drop-into-agent
    // behavior, but suppress distance-based removal; removal is handled below
    // as an intentional high-velocity flick gesture instead.
    dragAndDrop = cy.compoundDragAndDrop({
        grabbedNode: (node) => editableRoleLayer && node.data("kind") === "work-function",
        dropTarget: (node) => editableRoleLayer && node.data("kind") === "agent",
        dropSibling: () => false,
        outThreshold: 1000000
    });
    cy.nodes(".placeholder").ungrabify().unselectify();

    // A quick flick removes a function from its current agent. Velocity is
    // measured in screen pixels so the gesture feels consistent at any zoom.
    // 1.15 px/ms is about 69 px in 60 ms: distinctly faster than an ordinary
    // deliberate repositioning drag. The 90 ms window smooths event jitter.
    const FLICK_DETACH_SPEED_PX_PER_MS = 1.15;
    const FLICK_SAMPLE_WINDOW_MS = 90;
    const FLICK_MIN_SAMPLE_MS = 45;
    const draggedFromAgent = new Map();
    const dragPointerSamples = new Map();
    const detachedByFlick = new Set();

    const getClientPointer = (event) => {
        const original = event?.originalEvent;
        const pointer = original?.touches?.[0] || original?.changedTouches?.[0] || original;
        if (!pointer || !Number.isFinite(pointer.clientX) || !Number.isFinite(pointer.clientY)) return null;
        return { x: pointer.clientX, y: pointer.clientY, time: performance.now() };
    };

    cy.nodes(".work-function").on("grab", (event) => {
        const node = event.target;
        const parent = node.parent();
        const sourceAgent = parent.length ? parent.data("agentName") : null;
        draggedFromAgent.set(node.id(), sourceAgent);
        detachedByFlick.delete(node.id());
        const pointer = getClientPointer(event);
        dragPointerSamples.set(node.id(), pointer ? [pointer] : []);
    });

    cy.nodes(".work-function").on("drag", (event) => {
        const node = event.target;
        const sourceAgent = draggedFromAgent.get(node.id());
        if (!sourceAgent || detachedByFlick.has(node.id())) return;

        const current = getClientPointer(event);
        if (!current) return;

        const samples = dragPointerSamples.get(node.id()) || [];
        samples.push(current);
        while (samples.length > 2 && current.time - samples[1].time > FLICK_SAMPLE_WINDOW_MS) {
            samples.shift();
        }
        dragPointerSamples.set(node.id(), samples);

        const first = samples[0];
        const elapsed = current.time - first.time;
        if (elapsed < FLICK_MIN_SAMPLE_MS) return;

        const distance = Math.hypot(current.x - first.x, current.y - first.y);
        const speed = distance / elapsed;
        if (speed >= FLICK_DETACH_SPEED_PX_PER_MS) {
            // Reparent immediately so the node can continue moving freely.
            // The normal dragfree allocation handler then removes the source
            // agent from UserData.Authority / UserData.Competency.
            node.move({ parent: null });
            detachedByFlick.add(node.id());
        }
    });

    const updateAllocations = (event) => {
        const node = event?.target;
        const changed = syncRoleMembershipForDraggedNode(node, draggedFromAgent.get(node?.id()));
        draggedFromAgent.delete(node?.id());
        dragPointerSamples.delete(node?.id());
        detachedByFlick.delete(node?.id());
        syncEditor();
        if (changed) {
            setStatus(`${editableRoleLayer === "competency" ? "Competency" : "Authority"} membership updated`);
            scheduleRoleMismatchOverlayUpdate();
        }
    };
    cy.nodes(".work-function").on("dragfree", updateAllocations);
    
    cy.on("dragfree", "node", (event) => {
        const movedNode = event.target;
        const modelId = movedNode.data("modelId");
        if (modelId) {
            const p = movedNode.position();
            activePositionMap.set(modelId, { x: p.x, y: p.y });
        }
        captureCurrentGraphViewState();
    });

    nodeSelectionOrder = []; 
    cy.on("select", "node", (event) => {
        const node = event.target;
        if (node.data("modelId") && !nodeSelectionOrder.includes(node)) nodeSelectionOrder.push(node);
        refreshSelection(); updateEdgeButton();
    });

    cy.on("unselect", "node", (event) => {
        const node = event.target;
        nodeSelectionOrder = nodeSelectionOrder.filter((n) => n.id() !== node.id());
        refreshSelection(); updateEdgeButton();
    });

    cy.on("tap", "node", refreshSelection);
    cy.on("dbltap", "node.agent", (event) => {
        event.originalEvent?.preventDefault?.();
        renameAgent(event.target.data("agentName"));
    });
    
    cy.on('mouseover', 'node, edge', (event) => {
        const el = event.target;
        let text = "";
        if (el.data('kind') === "role-membership") {
            text = `${el.data('roleLayer') === "competency" ? "Competency" : "Authority"} membership: ${el.data('agentId')} ↔ ${el.data('modelId')}. Select and delete to remove this membership.`;
        } else if (el.hasClass('highlight-betweenness')) text = "High Betweenness: A critical bridge or bottleneck. Many system paths must flow through this node.";
        else if (el.hasClass('highlight-interdependence')) text = "Cross-Agent Interdependence: Marks a critical coordination boundary where a shared resource relies on a handoff between two distinct agents.";
        else if (el.hasClass('highlight-cycle')) text = "Feedback Cycle: A continuous loop of functions and resources. Changes here can cascade through the loop.";
        
        if (text) { elements.tooltip.textContent = text; elements.tooltip.hidden = false; }
    });

    cy.on('mousemove', (event) => {
        if (!elements.tooltip.hidden && event.originalEvent) {
            elements.tooltip.style.left = (event.originalEvent.clientX + 15) + "px";
            elements.tooltip.style.top = (event.originalEvent.clientY + 15) + "px";
        }
    });

    cy.on('mouseout', 'node, edge', () => elements.tooltip.hidden = true);
    refreshSelection();
    
    cy.on('pan zoom position', updateTutorialPosition);
    if (tutorialInitialized) {
        checkDynamicInterdependencies();
        updateTutorialPosition();
    }
}

function syncRoleMembershipForDraggedNode(cyNode, sourceAgentName) {
    const nodeId = cyNode?.data?.('modelId');
    const modelNode = nodeId ? model.GraphData.Nodes[nodeId] : null;
    const roleLayer = editableRoleLayer;
    if (!nodeId || !modelNode || !isWorkFunction(modelNode) || !roleLayer) return false;
    const fieldName = roleLayer === "competency" ? "Competency" : "Authority";

    const currentMembers = getAgentNamesForNode(nodeId, fieldName);
    const parent = cyNode.parent();
    const droppedAgent = parent.length && parent.data('kind') === 'agent'
        ? parent.data('agentName')
        : null;

    let nextMembers = currentMembers;
    if (roleLayer === "authority") {
        nextMembers = droppedAgent ? [droppedAgent] : [];
    } else if (droppedAgent) {
        nextMembers = [droppedAgent, ...currentMembers.filter((name) => name !== droppedAgent)];
    } else if (sourceAgentName) {
        nextMembers = currentMembers.filter((name) => name !== sourceAgentName);
    }
    if (nextMembers.length === currentMembers.length &&
        nextMembers.every((name, index) => name === currentMembers[index])) return false;

    modelNode.UserData[fieldName] = nextMembers;

    if (!droppedAgent && nextMembers.length) {
        const nextParent = cy.nodes().filter((node) =>
            node.data("kind") === "agent" && node.data("agentName") === nextMembers[0]
        );
        if (nextParent.length) cyNode.move({ parent: nextParent.id() });
    }

    const competencyAgents = getAgentNamesForNode(nodeId, "Competency");
    const authorityAgents = getAssignedAgentNames(nodeId);
    cyNode.data('competencyAgents', competencyAgents);
    cyNode.data('authorityAgents', authorityAgents);
    cyNode.data('assignedAgents', authorityAgents);
    refreshRoleMembershipEdgesForNode(nodeId);
    return true;
}

function getRoleMembershipEdges(nodeId, node, nodeCyId, agentIds) {
    if (!isWorkFunction(node)) return [];
    const edges = [];
    const authorityAgents = new Set(node.UserData.Authority || []);
    for (const [roleLayer, property] of [["competency", "Competency"], ["authority", "Authority"]]) {
        if (!visibleRoleLayers.has(roleLayer)) continue;
        if (roleLayer === "authority" && editableRoleLayer !== "authority") continue;
        const members = node.UserData[property] || [];
        if (roleLayer === "authority" && members.length < 2) continue;
        const primary = roleLayer === editableRoleLayer ? members[0] : null;
        members.forEach((agentId, index) => {
            if (agentId === primary) return;
            if (roleLayer === "competency" &&
                editableRoleLayer === "authority" &&
                authorityAgents.has(agentId)) return;
            const target = agentIds.get(agentId);
            if (!target) return;
            edges.push({
                data: {
                    id: `role-membership-${roleLayer}-${nodeCyId}-${index}`,
                    source: nodeCyId,
                    target,
                    modelId: nodeId,
                    agentId,
                    roleLayer,
                    kind: "role-membership"
                },
                classes: `${roleLayer}-membership`
            });
        });
    }
    return edges;
}

function refreshRoleMembershipEdgesForNode(nodeId) {
    if (!cy) return;
    const nodeCy = cy.nodes().filter((node) => node.data("modelId") === nodeId).first();
    if (nodeCy.empty()) return;
    cy.edges().filter((edge) =>
        edge.data("kind") === "role-membership" && edge.data("modelId") === nodeId
    ).remove();
    const agentIds = new Map();
    cy.nodes().filter((node) => node.data("kind") === "agent").forEach((agent) => {
        agentIds.set(agent.data("agentName"), agent.id());
    });
    cy.add(getRoleMembershipEdges(nodeId, model.GraphData.Nodes[nodeId], nodeCy.id(), agentIds));
}

function reverseEdge(edgeIndex) {
    const edge = model.GraphData.Edges[edgeIndex];
    const temp = edge.Source;
    edge.Source = edge.Target;
    edge.Target = temp;
    renderGraph();
    syncEditor();
    setStatus(`Reversed edge to ${edge.Source} → ${edge.Target}`);
}

function clearAnalysis() {
    if (!cy) return;
    cy.elements().removeClass('dimmed highlight-interdependence highlight-betweenness highlight-cycle');
    cy.elements().removeStyle(); 
    setStatus("Analysis cleared.");
}

function assignedAgentsForCyNode(node) {
    const assigned = node?.data?.('assignedAgents');
    if (Array.isArray(assigned)) return assigned;

    // Backward-compatible fallback for graph elements created before the
    // explicit assignedAgents Cytoscape data field was added.
    if (editableRoleLayer !== "authority") return [];
    const parentId = node?.data?.('parent');
    if (!parentId || !cy) return [];
    const parent = cy.getElementById(parentId);
    const agentName = parent.empty() ? null : parent.data('agentName');
    return agentName ? [agentName] : [];
}

function getInterdependencies() {
    if (!cy) return [];
    const resources = cy.nodes("[kind = 'resource']");
    let results = [];
    
    resources.forEach(resource => {
        const connectedAgents = new Set();
        const agentsList = [];
        
        resource.connectedEdges().forEach(edge => {
            const neighbor = edge.source().id() === resource.id() ? edge.target() : edge.source();
            assignedAgentsForCyNode(neighbor).forEach((agentName) => {
                if (!connectedAgents.has(agentName)) {
                    connectedAgents.add(agentName);
                    agentsList.push(agentName);
                }
            });
        });
        
        if (connectedAgents.size >= 2) {
            results.push({
                id: resource.id(),
                modelId: resource.data('modelId'),
                name: resource.data('label') || resource.data('modelId'),
                agents: agentsList,
                x: resource.position('x')
            });
        }
    });
    
    return results.sort((a, b) => a.x - b.x);
}

function showTutorialForCurrentInterdep() {
    if (!isTutorialMode || activeInterdependencies.length === 0 || currentInterdepIndex >= activeInterdependencies.length) {
        elements.tutorialPanel.hidden = true;
        return;
    }
    
    const current = activeInterdependencies[currentInterdepIndex];
    cy.elements().removeClass('highlight-interdependence dimmed');
    cy.elements().addClass('dimmed');
    
    const resNode = cy.getElementById(current.id);
    if (resNode.empty()) {
        currentInterdepIndex++;
        showTutorialForCurrentInterdep();
        return;
    }
    
    resNode.removeClass('dimmed');
    const connectedEdges = resNode.connectedEdges();
    const sharedEdges = connectedEdges.filter(edge => {
        const neighbor = edge.source().id() === resNode.id() ? edge.target() : edge.source();
        return assignedAgentsForCyNode(neighbor).length > 0;
    });
    sharedEdges.removeClass('dimmed').addClass('highlight-interdependence');
    sharedEdges.connectedNodes().removeClass('dimmed');

    const agentText = current.agents.length === 2 ? `${current.agents[0]} and ${current.agents[1]}` : current.agents.join(", ");
    elements.tutorialDynamicText.textContent = `"${current.name}" is being shared between ${agentText}. Consider what coordination functions each would need to perform to enable greater coordination between them.`;

    const customFunctionResourceName = document.querySelector("#custom-function-resource-name");
    if (customFunctionResourceName) {
        customFunctionResourceName.textContent = current.name;
    }

    elements.tutorialPanel.hidden = false;
    document.getElementById('tutorial-default').hidden = true;
    
    elements.tutorialNextBtn.hidden = (currentInterdepIndex >= activeInterdependencies.length - 1);
    
    updateTutorialPosition();
}

function updateTutorialPosition() {
    if (elements.tutorialPanel.hidden || activeInterdependencies.length === 0) return;
    const current = activeInterdependencies[currentInterdepIndex];
    if (!cy) return;
    const node = cy.getElementById(current.id);
    if (!node || node.empty()) return;
    
    const pos = node.renderedPosition();
    const canvasRect = elements.canvas.getBoundingClientRect();
    
    elements.tutorialPanel.style.left = `${canvasRect.left + pos.x + 30}px`;
    elements.tutorialPanel.style.top = `${canvasRect.top + pos.y - 50 + window.scrollY}px`;
}

function checkDynamicInterdependencies() {
    if (!isTutorialMode || !tutorialInitialized) return;
    const currentInterdeps = getInterdependencies();
    const newInterdeps = currentInterdeps.filter(dep => !acknowledgedInterdeps.has(dep.id));
    
    if (newInterdeps.length > 0) {
        activeInterdependencies = newInterdeps;
        currentInterdepIndex = 0;
        showTutorialForCurrentInterdep();
    }
}

function addCoordinationFunctionAndResource(functionName, resourceName, dropPosition) {
    const cleanFunctionName = String(functionName || "").trim();
    const cleanResourceName = String(resourceName || "").trim();
    if (!cleanFunctionName) throw new Error("Enter a name for the coordination function.");
    if (!cleanResourceName) throw new Error("Enter a name for the output resource.");

    const nodes = model.GraphData.Nodes;
    const funcBase = "Coordination_" + cleanFunctionName.replace(/\s+/g, "");
    const funcId = uniqueKey(funcBase, nodes);
    nodes[funcId] = {
        Type: "SynchronyFunction",
        UserData: { FullName: cleanFunctionName, Duration: 0 }
    };

    const resBase = "Resource_" + cleanResourceName.replace(/\s+/g, "");
    const resId = uniqueKey(resBase, nodes);
    nodes[resId] = {
        Type: "BaseEnvironmentResource",
        UserData: { FullName: cleanResourceName }
    };

    const positionMap = getPositionMap(isLayeredView ? "layered" : "standard");
    positionMap.set(funcId, { x: dropPosition.x, y: dropPosition.y });
    positionMap.set(resId, { x: dropPosition.x, y: dropPosition.y + 120 });

    model.GraphData.Edges.push({
        Source: funcId,
        Target: resId,
        UserData: { QOS: "" }
    });

    renderGraph();
    syncEditor();
    setStatus(`Added coordination function '${cleanFunctionName}' and resource '${cleanResourceName}'`);

    // This also lets the tutorial notice any interdependency affected by the edit.
    checkDynamicInterdependencies();
}

function addCustomFunctionChip(rawName) {
    const name = String(rawName || "").trim();
    if (!name) return false;

    const list = document.querySelector("#custom-function-list");
    if (!list) {
        setStatus("The custom-function list is missing. Replace index.html with the matching version in this ZIP.", "error");
        return false;
    }

    const duplicate = Array.from(list.querySelectorAll(".draggable-function"))
        .some((item) => String(item.dataset.type || "").trim().toLowerCase() === name.toLowerCase());
    if (duplicate) {
        setStatus(`"${name}" is already available in the tutorial pane.`, "error");
        return false;
    }

    const item = document.createElement("div");
    item.className = "draggable-function custom-function user-defined-function";
    item.draggable = true;
    item.dataset.type = name;
    item.dataset.customFunction = "true";
    item.setAttribute("role", "button");
    item.setAttribute("aria-label", `Drag custom function ${name} into the graph`);
    item.textContent = name;
    item.title = `Drag "${name}" into the graph`;
    list.appendChild(item);

    setStatus(`Created "${name}". Drag its tile from the tutorial pane onto the graph.`);
    return true;
}

function submitCustomFunctionName() {
    const input = document.querySelector("#custom-function-name");
    if (!input) {
        setStatus("The custom-function input is missing. Replace index.html with the matching version in this ZIP.", "error");
        return;
    }
    const name = input.value.trim();
    if (!name) {
        setStatus("Type a name for your coordination function first.", "error");
        input.focus();
        return;
    }
    if (addCustomFunctionChip(name)) {
        input.value = "";
        input.focus();
    }
}

// A form submit handles both Enter and the Add button consistently.
const customFunctionForm = document.querySelector("#custom-function-form");
if (customFunctionForm) {
    customFunctionForm.addEventListener("submit", (event) => {
        event.preventDefault();
        submitCustomFunctionName();
    });
}

// Native drag preview: use the real, styled tile. Do not create an off-screen
// clone (Safari can render that as a text fragment or a distorted ghost).
document.addEventListener("dragstart", (event) => {
    const origin = event.target instanceof Element ? event.target : null;
    const item = origin?.closest(".draggable-function[draggable='true']");
    if (!item || !event.dataTransfer) return;

    const functionName = String(item.dataset.type || item.textContent || "").trim();
    if (!functionName || functionName === "__CUSTOM_FUNCTION__") {
        event.preventDefault();
        return;
    }

    event.dataTransfer.clearData();
    // text/plain is the most interoperable format; the private type is a backup.
    event.dataTransfer.setData("text/plain", functionName);
    try {
        event.dataTransfer.setData("application/x-jsat-function", functionName);
    } catch (_) {
        // Some Safari versions only allow the standard text/plain type.
    }
    event.dataTransfer.effectAllowed = "copy";

    // Capture the actual rendered chip to avoid the browser's text-only ghost.
    const rect = item.getBoundingClientRect();
    try {
        event.dataTransfer.setDragImage(item, Math.min(24, rect.width / 2), rect.height / 2);
    } catch (_) {
        // Fall back to the browser's native preview if setDragImage is unavailable.
    }
});

// The tutorial panel is positioned over the graph and can intercept pointer
// events. Listen at document level, then accept drops by pointer coordinates
// only when they fall inside the actual Cytoscape canvas.
function pointerIsInsideGraph(event) {
    const rect = elements.canvas.getBoundingClientRect();
    return event.clientX >= rect.left && event.clientX <= rect.right &&
        event.clientY >= rect.top && event.clientY <= rect.bottom;
}

document.addEventListener("dragover", (event) => {
    if (!pointerIsInsideGraph(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
});

document.addEventListener("drop", (event) => {
    if (!pointerIsInsideGraph(event)) return;
    event.preventDefault();
    if (!cy || !event.dataTransfer) return;

    let functionName = "";
    try {
        functionName = event.dataTransfer.getData("application/x-jsat-function");
    } catch (_) {
        // Use text/plain below.
    }
    if (!functionName) functionName = event.dataTransfer.getData("text/plain");
    functionName = String(functionName || "").trim();
    if (!functionName || functionName === "__CUSTOM_FUNCTION__") return;

    const rect = elements.canvas.getBoundingClientRect();
    const renderedX = event.clientX - rect.left;
    const renderedY = event.clientY - rect.top;
    const dropPosition = {
        x: (renderedX - cy.pan("x")) / cy.zoom(),
        y: (renderedY - cy.pan("y")) / cy.zoom()
    };

    const resourceName = window.prompt(
        `Enter a name for the output resource of '${functionName}':\n(Leave blank to cancel)`
    );
    if (!resourceName || !resourceName.trim()) return;

    addCoordinationFunctionAndResource(functionName, resourceName, dropPosition);
});

function analyzeInterdependence() {
    if (!cy) return;
    clearAnalysis();
    
    let interdependentEdges = cy.collection();
    const resources = cy.nodes("[kind = 'resource']");
    
    resources.forEach(resource => {
        const connectedEdges = resource.connectedEdges();
        const connectedAgents = new Set();
        
        connectedEdges.forEach(edge => {
            const neighbor = edge.source().id() === resource.id() ? edge.target() : edge.source();
            assignedAgentsForCyNode(neighbor).forEach((agentName) => connectedAgents.add(agentName));
        });
        
        if (connectedAgents.size >= 2) {
            const sharedEdges = connectedEdges.filter(edge => {
                const neighbor = edge.source().id() === resource.id() ? edge.target() : edge.source();
                return assignedAgentsForCyNode(neighbor).length > 0;
            });
            interdependentEdges = interdependentEdges.union(sharedEdges);
        }
    });

    if (interdependentEdges.length === 0) {
        setStatus("No interdependence found (no resources are shared between different agents).");
        return;
    }

    cy.elements().addClass('dimmed');
    interdependentEdges.removeClass('dimmed').addClass('highlight-interdependence');
    interdependentEdges.connectedNodes().removeClass('dimmed');
    
    setStatus(`Interdependence: Highlighted shared resources acting as bridges between different agents.`);
    
    if (isLayeredView && isTutorialMode) {
        tutorialInitialized = true;
        acknowledgedInterdeps.clear();
        activeInterdependencies = getInterdependencies();
        if (activeInterdependencies.length > 0) {
            currentInterdepIndex = 0;
            showTutorialForCurrentInterdep();
        } else {
            elements.tutorialPanel.hidden = true;
        }
    }
}

function analyzeCycles() {
    if (!cy) return;
    clearAnalysis();
    const modelElements = cy.elements("[kind != 'agent'][kind != 'placeholder'][kind != 'layer-bg']");
    const nodes = modelElements.nodes().toArray();
    const simpleCycles = [];
    // Simple-cycle enumeration is exponential in dense graphs. Bound search
    // work and result size so optional analysis cannot freeze the browser.
    const MAX_CYCLES = 250, MAX_SEARCH_STEPS = 50000, MAX_CYCLE_DEPTH = 80;
    let searchSteps = 0, truncated = false;

    for (const startNode of nodes) {
        if (truncated) break;
        const stack = [{ node: startNode, nodePath: [startNode], edgePath: [] }];
        while (stack.length) {
            if (++searchSteps > MAX_SEARCH_STEPS || simpleCycles.length >= MAX_CYCLES) {
                truncated = true;
                break;
            }
            const current = stack.pop();
            if (current.nodePath.length >= MAX_CYCLE_DEPTH) {
                truncated = true;
                continue;
            }
            current.node.outgoers("edge").intersection(modelElements).forEach((edge) => {
                if (simpleCycles.length >= MAX_CYCLES) {
                    truncated = true;
                    return;
                }
                const target = edge.target();
                if (target.id() === startNode.id()) {
                    simpleCycles.push({ nodes: current.nodePath, edges: [...current.edgePath, edge] });
                } else if (target.id() > startNode.id() &&
                    !current.nodePath.some((node) => node.id() === target.id())) {
                    stack.push({ node: target, nodePath: [...current.nodePath, target],
                        edgePath: [...current.edgePath, edge] });
                }
            });
            if (truncated) break;
        }
    }

    if (!simpleCycles.length) {
        setStatus(truncated
            ? "Cycle search reached its safety limit before finding a cycle. Simplify the graph or inspect smaller sections."
            : "No functional cycles or feedback loops found.");
        return;
    }
    const colors = ["#c95e43", "#176b5a", "#b18a37", "#53625c", "#bd6b49", "#8fa99a", "#a34730"];
    let allCycleElements = cy.collection();
    simpleCycles.sort((a, b) => a.nodes.length - b.nodes.length);
    simpleCycles.forEach((cycle, index) => {
        const color = colors[index % colors.length];
        const group = cy.collection(cycle.nodes).union(cy.collection(cycle.edges));
        group.addClass("highlight-cycle");
        group.style({ "border-color": color, "line-color": color, "target-arrow-color": color });
        allCycleElements = allCycleElements.union(group);
    });
    cy.elements().addClass("dimmed");
    allCycleElements.removeClass("dimmed");
    setStatus(truncated
        ? `Cycles: Highlighted ${simpleCycles.length} cycle(s); search was capped to keep the editor responsive.`
        : `Cycles: Highlighted ${simpleCycles.length} distinct feedback loop(s) in different colors.`);
}

function analyzeBetweenness() {
    if (!cy) return;
    clearAnalysis();
    const analysisNodes = cy.nodes("[kind != 'agent'][kind != 'placeholder'][kind != 'layer-bg']");
    const analysisEdges = cy.edges("[kind != 'role-membership']");
    if (analysisNodes.length > 500 || analysisEdges.length > 3000) {
        setStatus(`Betweenness analysis skipped (${analysisNodes.length} nodes, ${analysisEdges.length} edges). Run it on a smaller submodel to avoid freezing the browser.`, "error");
        return;
    }
    
    const bc = cy.elements().betweennessCentrality();
    const nodes = cy.nodes("[kind != 'agent'][kind != 'placeholder'][kind != 'layer-bg']");
    if (nodes.length === 0) return;

    nodes.forEach(n => n.data('bc_score', bc.betweenness(n)));
    const sortedNodes = nodes.sort((a, b) => b.data('bc_score') - a.data('bc_score'));
    const countToHighlight = Math.max(1, Math.min(4, Math.ceil(nodes.length * 0.15)));
    const highNodes = sortedNodes.slice(0, countToHighlight).filter(n => n.data('bc_score') > 0);

    if (highNodes.length === 0) { setStatus("High Betweenness: Graph is too linear/disconnected to have central bottlenecks."); return; }

    cy.elements().addClass('dimmed');
    highNodes.removeClass('dimmed').addClass('highlight-betweenness');
    setStatus(`High Betweenness: Highlighted ${highNodes.length} node(s) acting as critical bridges or bottlenecks in the system.`);
}

function setModel(value, fileName = activeFileName) {
    const switchingFile = !model || fileName !== activeFileName;
    if (switchingFile) {
        // Preserve the outgoing file's layout before changing the active key.
        if (cy) {
            captureCurrentGraphViewState();
            closeNodeContextMenu();
            cy.destroy();
            cy = null;
            dragAndDrop = null;
        }
        nodePositions.clear();
        layeredNodePositions.clear();
        savedGraphViewports.standard = null;
        savedGraphViewports.layered = null;
        hasRenderedView.standard = false;
        hasRenderedView.layered = false;
        tutorialInitialized = false;
        elements.tutorialPanel.hidden = true;
        activeFileName = fileName;
        loadPersistedLayout(fileName);
    }
    model = validateModel(value);
    activeFileName = fileName;
    hydrateNodePositionsFromModel();
    refreshFunctionGroupOptions();
    renderGraph(); syncEditor();
    elements.runSimulation.disabled = !simulationEnabled;
    setStatus(`Loaded ${activeFileName}`);
}

function loadFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.addEventListener("load", () => {
        try { setModel(JSON.parse(String(reader.result)), file.name); } 
        catch (error) { setStatus(error.message, "error"); }
    });
    reader.addEventListener("error", () => setStatus(`Could not read ${file.name}.`, "error"));
    reader.readAsText(file);
}

function uniqueKey(base, keys) {
    let key = base; let index = 2;
    while (Object.hasOwn(keys, key)) { key = `${base}_${index}`; index += 1; }
    return key;
}

function addNode() {
    const nodes = model.GraphData.Nodes; const id = uniqueKey("NewFunction", nodes);
    nodes[id] = { Type: "DistributedWorkFunction", UserData: { FullName: id, Duration: 0, JSATLayer: "distributed-work", Competency: [], Authority: [] } };
    renderGraph(); syncEditor(); setStatus(`Added node "${id}"`);
}
function addAgent() {
    const agents = model.GraphData.Agents; const name = uniqueKey("NewAgent", agents);
    agents[name] = {};
    renderGraph(); syncEditor(); setStatus(`Added agent "${name}"`);
}

function renameAgent(oldName) {
    if (!model || !Object.hasOwn(model.GraphData.Agents, oldName)) return;
    const proposed = window.prompt(`Rename agent "${oldName}" to:`, oldName);
    if (proposed === null) return;
    const newName = proposed.trim();
    if (!newName) return setStatus("Agent names cannot be blank.", "error");
    if (newName === oldName) return;
    if (Object.hasOwn(model.GraphData.Agents, newName)) {
        return setStatus(`An agent named "${newName}" already exists.`, "error");
    }

    model.GraphData.Agents = Object.fromEntries(
        Object.entries(model.GraphData.Agents).map(([name, value]) => [
            name === oldName ? newName : name, value
        ])
    );
    for (const node of Object.values(model.GraphData.Nodes)) {
        if (!isWorkFunction(node) || !node.UserData) continue;
        for (const role of ["Competency", "Authority"]) {
            if (Array.isArray(node.UserData[role])) {
                node.UserData[role] = node.UserData[role].map((name) => name === oldName ? newName : name);
            }
        }
    }
    renderGraph();
    syncEditor();
    setStatus(`Renamed agent "${oldName}" to "${newName}".`);
}
function addResource() {
    const nodes = model.GraphData.Nodes; const id = uniqueKey("NewResource", nodes);
    nodes[id] = { Type: "BaseEnvironmentResource", UserData: { FullName: id, JSATLayer: "taskwork-resources" } };
    renderGraph(); syncEditor(); setStatus(`Added resource "${id}"`);
}

function addEdge() {
    if (!cy || nodeSelectionOrder.length !== 2) {
        setStatus("Select exactly two graph nodes to add an edge.", "error");
        return;
    }

    const sourceNode = cy.getElementById(nodeSelectionOrder[0].id());
    const targetNode = cy.getElementById(nodeSelectionOrder[1].id());
    const source = sourceNode.data("modelId");
    const target = targetNode.data("modelId");
    if (!source || !target || sourceNode.empty() || targetNode.empty()) {
        setStatus("Only two model nodes can be connected.", "error");
        return;
    }

    // Add the model edge and its Cytoscape edge in-place. No graph rebuild means
    // every node keeps its exact current x/y coordinate, pan, and zoom.
    const edgeIndex = model.GraphData.Edges.length;
    model.GraphData.Edges.push({ Source: source, Target: target, UserData: { QOS: "" } });
    cy.add({
        group: "edges",
        data: {
            id: `model-edge-${edgeIndex}`,
            modelIndex: edgeIndex,
            source: sourceNode.id(),
            target: targetNode.id(),
            sourceModelId: source,
            targetModelId: target
        }
    });

    syncEditor();
    setStatus(`Added edge ${source} → ${target}; node coordinates were preserved.`);
    // Leave the graph exactly where it is; clear the selection for the next link.
    cy.$(":selected").unselect();
    nodeSelectionOrder = [];
    updateEdgeButton();
    refreshSelection();
    persistLayout();
    checkDynamicInterdependencies();
}

function deleteSelected() {
    const selected = cy.$(":selected");
    if (selected.length === 0) { setStatus("Select at least one graph element to delete.", "error"); return; }
    const nodeIds = new Set(); const edgeIndexes = new Set(); const agentIds = new Set(); const roleMemberships = [];
    selected.forEach((element) => {
        if (element.isEdge()) {
            if (element.data("kind") === "role-membership") {
                roleMemberships.push({
                    nodeId: element.data("modelId"),
                    agentId: element.data("agentId"),
                    role: element.data("roleLayer") === "competency" ? "Competency" : "Authority"
                });
            } else {
                const index = Number(element.id().replace("model-edge-", ""));
                if (Number.isInteger(index)) edgeIndexes.add(index);
            }
        } else if (element.data("kind") === "agent") agentIds.add(element.data("agentName"));
        else if (element.data("modelId")) nodeIds.add(element.data("modelId"));
    });
    for (const agentId of agentIds) delete model.GraphData.Agents[agentId];
    for (const { nodeId, agentId, role } of roleMemberships) {
        const node = model.GraphData.Nodes[nodeId];
        if (node?.UserData && Array.isArray(node.UserData[role])) {
            node.UserData[role] = node.UserData[role].filter((memberId) => memberId !== agentId);
        }
    }
    for (const id of nodeIds) {
        delete model.GraphData.Nodes[id];
        nodePositions.delete(id);
        layeredNodePositions.delete(id);
    }
    if (agentIds.size) {
        Object.values(model.GraphData.Nodes).forEach((node) => {
            if (!node?.UserData || typeof node.UserData !== "object" || Array.isArray(node.UserData)) return;
            for (const role of ["Competency", "Authority"]) {
                if (Array.isArray(node.UserData[role])) {
                    node.UserData[role] = node.UserData[role].filter((agentId) => !agentIds.has(agentId));
                }
            }
        });
    }
    model.GraphData.Edges = model.GraphData.Edges.filter((edge, index) => !edgeIndexes.has(index) && !nodeIds.has(edge.Source) && !nodeIds.has(edge.Target));
    refreshFunctionGroupOptions();
    renderGraph(); syncEditor(); setStatus("Selected graph elements deleted");
}

function applyJson() {
    try { setModel(JSON.parse(elements.jsonEditor.value)); } 
    catch (error) { setStatus(`JSON was not applied: ${error.message}`, "error"); }
}

function downloadJson() {
    // Capture the latest live Cytoscape coordinates before serializing. This
    // also covers a download immediately after a node drag.
    if (cy) captureCurrentGraphViewState();
    const blob = new Blob([`${JSON.stringify(model, null, 2)}\n`], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = activeFileName.replace(/\.json$/i, "") + "-edited.json";
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus("Downloaded edited JSON");
}

async function runSimulation() {
    elements.runSimulation.disabled = true; elements.viewResults.hidden = true; setStatus("Running WMC simulation…", "loading");
    try {
        setModel(JSON.parse(elements.jsonEditor.value)); setStatus("Running WMC simulation…", "loading");
        const response = await fetch("/api/runs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(model) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Simulation failed (${response.status}).`);
        if (resultsUrlTemplate) { elements.viewResults.href = resultsUrlTemplate.replace("{runId}", encodeURIComponent(result.runId)); elements.viewResults.hidden = false; }
        setStatus(`Simulation complete (${result.eventCount} action events)`);
    } catch (error) { setStatus(error.message || String(error), "error"); } 
    finally { elements.runSimulation.disabled = false; }
}

elements.valueForm.addEventListener("submit", (event) => {
    event.preventDefault();
    try {
        if (typeof saveDialogValue !== "function") return;
        const nextDialog = saveDialogValue(elements.valueInput.value);
        if (nextDialog) {
            // Advance to the next naming step without closing/reopening the dialog.
            openValueDialog(nextDialog);
        } else {
            elements.valueDialog.close();
        }
    } catch (error) {
        setStatus(`Value was not saved: ${error.message || error}`, "error");
    }
});
elements.valueDialog.addEventListener("close", () => { saveDialogValue = null; });
document.querySelectorAll("[data-close-dialog]").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));

elements.openFile.addEventListener("click", () => elements.fileInput.click());
elements.fileInput.addEventListener("change", (event) => loadFile(event.target.files[0]));
elements.addNode.addEventListener("click", addNode);
elements.addResource.addEventListener("click", addResource);
elements.addAgent.addEventListener("click", addAgent);
elements.addEdge.addEventListener("click", addEdge);
elements.deleteSelected.addEventListener("click", deleteSelected);
elements.applyJson.addEventListener("click", applyJson);
elements.formatJson.addEventListener("click", () => {
    try { elements.jsonEditor.value = JSON.stringify(JSON.parse(elements.jsonEditor.value), null, 2); setStatus("JSON formatted"); } 
    catch (error) { setStatus(`JSON is invalid: ${error.message}`, "error"); }
});
elements.download.addEventListener("click", downloadJson);
elements.runSimulation.addEventListener("click", runSimulation);
elements.analyzeInterdependence.addEventListener("click", analyzeInterdependence);
elements.analyzeCycles.addEventListener("click", analyzeCycles);
elements.analyzeBetweenness.addEventListener("click", analyzeBetweenness);
elements.clearAnalysis.addEventListener("click", clearAnalysis);

if (elements.groupByFunctionTypeOptions) {
    elements.groupByFunctionTypeOptions.addEventListener("change", (event) => {
        const checkbox = event.target.closest('input[data-function-type]');
        if (!checkbox) return;
        const type = checkbox.dataset.functionType;
        if (checkbox.checked) selectedFunctionTypes.add(type);
        else [...selectedFunctionTypes].forEach((selectedType) => {
            if (selectedType.toLocaleLowerCase() === type.toLocaleLowerCase()) selectedFunctionTypes.delete(selectedType);
        });
        updateFunctionGroupPickerSummary();
        scheduleFunctionGroupOverlayUpdate();

        const selected = [...selectedFunctionTypes];
        if (selected.length === 0) {
            setStatus("Function grouping is off");
            return;
        }
        const counts = selected.map((selectedType) => {
            const count = Object.values(model?.GraphData?.Nodes || {}).filter((node) =>
                isWorkFunction(node) && getNodeMacrocognitiveTypes(node).some((value) =>
                    value.toLocaleLowerCase() === selectedType.toLocaleLowerCase()
                )
            ).length;
            return `${selectedType}: ${count}`;
        });
        setStatus(`Grouped by ${selected.length} macrocognitive type(s) — ${counts.join("; ")}`);
    });
}

if (elements.clearFunctionGrouping) {
    elements.clearFunctionGrouping.addEventListener("click", () => {
        selectedFunctionTypes.clear();
        if (elements.groupByFunctionTypeOptions) {
            elements.groupByFunctionTypeOptions.querySelectorAll('input[data-function-type]').forEach((input) => {
                input.checked = false;
            });
        }
        updateFunctionGroupPickerSummary();
        scheduleFunctionGroupOverlayUpdate();
        if (elements.groupByFunction) elements.groupByFunction.open = false;
        setStatus("Function grouping is off");
    });
}

if (elements.groupByFunction) {
    elements.groupByFunction.addEventListener("toggle", () => {
        if (elements.groupByFunction.open) refreshFunctionGroupOptions();
    });
}

function updateRoleLayerControls() {
    elements.showCompetencyLayer.checked = visibleRoleLayers.has("competency");
    elements.showAuthorityLayer.checked = visibleRoleLayers.has("authority");
    elements.editCompetencyLayer.checked = editableRoleLayer === "competency";
    elements.editAuthorityLayer.checked = editableRoleLayer === "authority";
    elements.editCompetencyLayer.disabled = !visibleRoleLayers.has("competency");
    elements.editAuthorityLayer.disabled = !visibleRoleLayers.has("authority");
    elements.agentLayerLegend.textContent = editableRoleLayer
        ? `Agent compound: ${editableRoleLayer === "competency" ? "Competency" : "Authority"} (editable)`
        : "Agent compounds hidden";
}

function applyRoleLayerControls() {
    visibleRoleLayers = new Set([
        ...(elements.showCompetencyLayer.checked ? ["competency"] : []),
        ...(elements.showAuthorityLayer.checked ? ["authority"] : [])
    ]);

    if (!visibleRoleLayers.has(editableRoleLayer)) {
        editableRoleLayer = visibleRoleLayers.has("authority")
            ? "authority"
            : visibleRoleLayers.has("competency") ? "competency" : null;
    }

    updateRoleLayerControls();
    if (model) renderGraph();
    const visibleLabels = [...visibleRoleLayers].map((layer) => layer === "competency" ? "Competency" : "Authority");
    setStatus(visibleLabels.length ? `Showing ${visibleLabels.join(" and ")} layer${visibleLabels.length > 1 ? "s" : ""}` : "Agent layers hidden");
}

function selectEditableRoleLayer(layer) {
    if (!visibleRoleLayers.has(layer)) return;
    editableRoleLayer = layer;
    updateRoleLayerControls();
    if (model) renderGraph();
    setStatus(`${layer === "competency" ? "Competency" : "Authority"} is the editable agent layer`);
}

elements.showCompetencyLayer.addEventListener("change", applyRoleLayerControls);
elements.showAuthorityLayer.addEventListener("change", applyRoleLayerControls);
elements.editCompetencyLayer.addEventListener("change", () => selectEditableRoleLayer("competency"));
elements.editAuthorityLayer.addEventListener("change", () => selectEditableRoleLayer("authority"));
updateRoleLayerControls();

elements.toggleLayers.addEventListener("click", () => {
    isLayeredView = !isLayeredView;
    elements.toggleLayers.textContent = isLayeredView ? "JSAT Layered View: ON" : "JSAT Layered View: OFF";
    renderGraph();
});

elements.toggleTutorial.addEventListener("click", () => {
    isTutorialMode = !isTutorialMode;
    elements.toggleTutorial.textContent = isTutorialMode ? "Tutorial Prompts: ON" : "Tutorial Prompts: OFF";
    
    if (!isTutorialMode) {
        elements.tutorialPanel.hidden = true;
        tutorialInitialized = false;
    }
});

elements.tutorialNextBtn.addEventListener('click', () => {
    const current = activeInterdependencies[currentInterdepIndex];
    if (current) acknowledgedInterdeps.add(current.id);
    currentInterdepIndex++;
    if (currentInterdepIndex >= activeInterdependencies.length) {
        elements.tutorialPanel.hidden = true;
        clearAnalysis();
    } else {
        showTutorialForCurrentInterdep();
    }
});

elements.tutorialDismissBtn.addEventListener('click', () => {
    const current = activeInterdependencies[currentInterdepIndex];
    if (current) acknowledgedInterdeps.add(current.id);
    elements.tutorialPanel.hidden = true;
    clearAnalysis();
});

async function initialize() {
    let settingsError = null;
    try {
        const response = await fetch("/api/config");
        if (response.status !== 404 && !response.ok) throw new Error(`Could not load server settings (${response.status}).`);
        if (response.status !== 404) {
            const config = await response.json(); simulationEnabled = config.simulationEnabled === true;
            resultsUrlTemplate = typeof config.resultsUrl === "string" ? config.resultsUrl : null;
            elements.runSimulation.hidden = !simulationEnabled; elements.runSimulation.disabled = !simulationEnabled || !model;
        }
    } catch (error) { settingsError = `Server settings are unavailable: ${error.message || error}`; }
    try {
        const response = await fetch(modelUrl);
        if (!response.ok) throw new Error(`Could not load the example model (${response.status}).`);
        setModel(await response.json(), "example-model.json");
        if (settingsError) setStatus(`Loaded example-model.json. ${settingsError}`, "error");
    } catch (error) { setStatus(`Could not load the example model: ${error.message || error}. Open a JSON model to begin.`, "error"); }
}

// --- Custom Node Context Menu Handlers ---
// Suppress the browser's native menu over the graph so right-click is reserved
// for the Cytoscape node editor. The cxttap handler above opens the actual form.
if (elements.canvas) {
    elements.canvas.addEventListener("contextmenu", (event) => {
        // The graph owns right-click behavior; suppress the browser menu here.
        event.preventDefault();
    });
}

if (elements.nodeContextCancel) {
    elements.nodeContextCancel.addEventListener("click", closeNodeContextMenu);
}

if (elements.nodeContextForm) {
    elements.nodeContextForm.addEventListener("submit", (event) => {
        event.preventDefault();
        const modelId = currentNodeForMenu;
        if (!modelId || !model) return;

        const node = model.GraphData.Nodes[modelId];
        if (!node) {
            closeNodeContextMenu();
            return;
        }
        if (!node.UserData || typeof node.UserData !== "object" || Array.isArray(node.UserData)) {
            node.UserData = {};
        }

        const selectedLayer = JSAT_LAYER_BY_KEY.get(elements.modelElementTypeInput.value);
        if (!selectedLayer) {
            setStatus("Choose one of the four JSAT layers for Model element type.", "error");
            elements.modelElementTypeInput.focus();
            return;
        }

        const durationValue = elements.nodeDurationInput.value.trim();
        const duration = durationValue === "" ? 0 : Number(durationValue);
        if (!Number.isFinite(duration) || duration < 0) {
            elements.nodeDurationInput.setCustomValidity("Enter a finite, non-negative duration.");
            elements.nodeDurationInput.reportValidity();
            return;
        }
        elements.nodeDurationInput.setCustomValidity("");

        node.UserData.FullName = elements.nodeNameInput.value.trim() || modelId;
        node.Type = selectedLayer.modelType;
        node.UserData.JSATLayer = selectedLayer.key;

        // NodeTypes is a list because a work function may support more than
        // one macrocognitive function (for example, both diagnosis and monitoring).
        if (isWorkFunction(node)) {
            const normalizedNodeTypes = [];
            const seenNodeTypes = new Set();
            selectedNodeTypesInMenu.forEach((rawType) => {
                const value = String(rawType || "").trim().replace(/\s+/g, " ");
                const key = value.toLocaleLowerCase();
                if (value && !seenNodeTypes.has(key)) {
                    seenNodeTypes.add(key);
                    normalizedNodeTypes.push(value);
                }
            });
            if (normalizedNodeTypes.length) node.UserData.NodeTypes = normalizedNodeTypes;
            else delete node.UserData.NodeTypes;
        } else {
            delete node.UserData.NodeTypes;
        }
        // Remove the old scalar property after it has been migrated to NodeTypes.
        delete node.UserData.NodeType;

        node.UserData.Duration = duration;

        if (isWorkFunction(node)) {
            const { capableAgents, assignedAgents } = readAgentRolesFromMenu();
            node.UserData.Competency = retainRoleMemberOrder(node.UserData.Competency, capableAgents);
            node.UserData.Authority = retainRoleMemberOrder(node.UserData.Authority, assignedAgents);
        } else {
            // Resources are not directly allocated as work functions.
            delete node.UserData.Authority;
            delete node.UserData.Competency;
        }

        closeNodeContextMenu();
        refreshFunctionGroupOptions();
        syncEditor();
        renderGraph();
        setStatus(`Updated properties for ${modelId}`);
    });
}

// Macrocognitive type chips are edited as a set: type a new/existing label,
// press Enter or Add, and remove individual chips with their × control.
if (elements.nodeTypeAdd) elements.nodeTypeAdd.addEventListener("click", addNodeTypeFromInput);
if (elements.nodeTypeInput) {
    elements.nodeTypeInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === ",") {
            event.preventDefault();
            addNodeTypeFromInput();
        }
    });
}
if (elements.nodeTypeChips) {
    elements.nodeTypeChips.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-remove-node-type]");
        if (!button) return;
        const type = button.dataset.removeNodeType;
        [...selectedNodeTypesInMenu].forEach((value) => {
            if (value.toLocaleLowerCase() === String(type).toLocaleLowerCase()) selectedNodeTypesInMenu.delete(value);
        });
        renderNodeTypeChips();
    });
}

// Explicitly manage the graph-options disclosure so it always closes on a
// second activation, outside click, or Escape.
if (elements.roleLayerControl) {
    const summary = elements.roleLayerControl.querySelector(":scope > summary");
    summary?.addEventListener("click", (event) => {
        event.preventDefault();
        elements.roleLayerControl.open = !elements.roleLayerControl.open;
    });
    document.addEventListener("pointerdown", (event) => {
        if (elements.roleLayerControl.open && !elements.roleLayerControl.contains(event.target)) {
            elements.roleLayerControl.open = false;
        }
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && elements.roleLayerControl.open) {
            elements.roleLayerControl.open = false;
        }
    });
}

// Multi-select grouping stays open while checkboxes are toggled. Click outside
// or press Escape to dismiss the picker without clearing its current selection.
document.addEventListener("pointerdown", (event) => {
    if (!elements.groupByFunction?.open) return;
    if (!elements.groupByFunction.contains(event.target)) elements.groupByFunction.open = false;
});
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && elements.groupByFunction?.open) {
        elements.groupByFunction.open = false;
    }
});

if (elements.modelElementTypeInput) {
    elements.modelElementTypeInput.addEventListener('change', () => {
        updateMacrocognitiveFieldVisibility();
        if (!currentNodeForMenu || !model) return;
        const node = model.GraphData.Nodes[currentNodeForMenu];
        if (node) populateAgentRoleControls(currentNodeForMenu, node);
    });
}

if (elements.agentRolesSection) {
    elements.agentRolesSection.addEventListener('toggle', () => {
        // Expanding the capability list changes the editor height. Re-measure
        // and clamp it beside the same node so the Save/Cancel controls remain
        // reachable within the viewport.
        requestAnimationFrame(repositionCurrentNodeContextMenu);
    });
}

// Clicking anywhere outside the popup closes it; clicking inside its form does not.
document.addEventListener("pointerdown", (event) => {
    const menu = elements.nodeContextMenu;
    if (!menu || menu.hidden || menu.contains(event.target)) return;

    // Do not consume right-button pointerdown on the graph. Cytoscape will
    // dispatch cxttap for that gesture and open the editor for the hit node.
    const isGraphRightClick = elements.canvas?.contains(event.target) && event.button === 2;
    if (!isGraphRightClick) closeNodeContextMenu();
});

document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && elements.nodeContextMenu && !elements.nodeContextMenu.hidden) {
        closeNodeContextMenu();
    }
});
// -----------------------------------------

initialize();

window.addEventListener("beforeunload", () => {
    if (cy) captureCurrentGraphViewState();
});