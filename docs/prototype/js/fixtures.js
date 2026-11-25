/* AgentArena — Static Fixture Data (works over file:// without fetch) */
window.FIXTURES = {
  tasks: [
    // Math (3)
    {
      id: "math-compound-loan",
      title: "Compound Interest & Early Payoff",
      category: "Math",
      difficulty: "Medium",
      checkType: "numeric",
      prompt: "A $24,000 loan has an annual nominal rate of 6.6% compounded monthly with fixed monthly payments of $520. After exactly 24 payments, what is the remaining principal balance rounded to the nearest cent?"
    },
    {
      id: "math-prime-sum",
      title: "Sum of Twin Primes Under 5,000",
      category: "Math",
      difficulty: "Easy",
      checkType: "exact",
      prompt: "Find the sum of all prime numbers p < 5000 such that p + 2 is also prime (count each qualifying lower prime p once). Return only the integer."
    },
    {
      id: "math-markov-steps",
      title: "Expected Steps in a 4-State Chain",
      category: "Math",
      difficulty: "Hard",
      checkType: "numeric",
      prompt: "A walker starts at state 0 on a line 0-1-2-3. From 0 it moves to 1 with probability 1. From 1 or 2 it moves left with probability 0.4 and right with probability 0.6. State 3 is absorbing. Compute the expected number of steps to reach state 3, rounded to 4 decimal places."
    },

    // Code (3)
    {
      id: "code-interval-merge",
      title: "Merge Overlapping Maintenance Windows",
      category: "Code",
      difficulty: "Easy",
      checkType: "exact",
      prompt: "Given intervals [[1,4],[2,6],[8,10],[10,12],[15,18]], write and run a Python function that merges overlapping or touching intervals and returns the total covered duration."
    },
    {
      id: "code-lru-trace",
      title: "LRU Cache Eviction Order",
      category: "Code",
      difficulty: "Medium",
      checkType: "regex",
      prompt: "Simulate an LRU cache of capacity 3 on operations: put(A,1), put(B,2), put(C,3), get(A), put(D,4), get(C), put(E,5). List the evicted keys in exact order separated by commas."
    },
    {
      id: "code-topo-cycles",
      title: "Detect Shortest Cycle in Directed Graph",
      category: "Code",
      difficulty: "Hard",
      checkType: "numeric",
      prompt: "Given directed edges [(0,1),(1,2),(2,0),(2,3),(3,4),(4,1),(4,5),(5,3)], find the length of the shortest directed cycle using Python."
    },

    // File QA (3)
    {
      id: "fileqa-sales-csv",
      title: "Q3 Regional Revenue Anomaly",
      category: "File QA",
      difficulty: "Easy",
      checkType: "contains",
      prompt: "Inspect data/q3_sales.csv and identify which region had the highest month-over-month revenue drop between August and September, along with the exact dollar drop."
    },
    {
      id: "fileqa-nginx-logs",
      title: "5xx Spike Root Endpoint",
      category: "File QA",
      difficulty: "Medium",
      checkType: "exact",
      prompt: "Read logs/access_2026_11.log and report the single API route that generated the most HTTP 502 responses between 14:00 and 15:00 UTC."
    },
    {
      id: "fileqa-contract-clauses",
      title: "SLA Credit Cap Comparison",
      category: "File QA",
      difficulty: "Hard",
      checkType: "judge only",
      prompt: "Compare docs/vendor_a_sla.txt and docs/vendor_b_sla.txt. Summarize which vendor offers better uptime credit protection for a 4-hour outage and cite the exact clause numbers."
    },

    // Reasoning (3)
    {
      id: "reason-schedule-puzzle",
      title: "Lab Bench Scheduling Constraints",
      category: "Reasoning",
      difficulty: "Medium",
      checkType: "exact",
      prompt: "Five students (Ali, Bora, Cem, Deniz, Ece) book 1-hour slots from 09:00 to 14:00. Ali is before Cem, Deniz is immediately after Bora, Ece cannot take 09:00 or 13:00, and Cem is at 12:00. Who is at 10:00?"
    },
    {
      id: "reason-bayes-sensor",
      title: "Sensor False-Positive Posterior",
      category: "Reasoning",
      difficulty: "Easy",
      checkType: "numeric",
      prompt: "A factory sensor detects a real defect with 98% sensitivity and has a 3% false-positive rate. Only 1.5% of parts are actually defective. If the sensor alarms, what is the probability (in percent, 2 decimals) that the part is truly defective?"
    },
    {
      id: "reason-ab-test-paradox",
      title: "Simpson's Paradox in Checkout Funnel",
      category: "Reasoning",
      difficulty: "Hard",
      checkType: "judge only",
      prompt: "Variant B has a higher conversion rate on both mobile and desktop separately, yet Variant A has a higher overall conversion rate. Explain concisely how traffic split causes this and what metric the team should report."
    }
  ],

  agents: [
    { id: "gemini-flash", name: "Gemini Flash", provider: "Gemini", model: "gemini-2.5-flash", enabled: true, color: "#2F6BFF", tools: ["python_exec", "calculator", "file_read"] },
    { id: "llama-33-70b", name: "Llama 3.3 70B", provider: "Groq", model: "llama-3.3-70b-versatile", enabled: true, color: "#F26B1D", tools: ["python_exec", "calculator"] },
    { id: "qwen-coder", name: "Qwen Coder", provider: "OpenRouter", model: "qwen/qwen-2.5-coder-32b-instruct", enabled: true, color: "#0E9F8E", tools: ["python_exec", "calculator", "file_read"] },
    { id: "mock-solver", name: "Mock Solver", provider: "Mock", model: "mock-solver-v1", enabled: true, color: "#5B6270", tools: ["python_exec", "calculator", "file_read"] },
    { id: "mock-guesser", name: "Mock Guesser", provider: "Mock", model: "mock-guesser-v1", enabled: true, color: "#8A91A0", tools: ["calculator"] },
    { id: "mock-slow", name: "Mock Slow", provider: "Mock", model: "mock-slow-v1", enabled: true, color: "#B0B6C2", tools: ["calculator", "python_exec"] },
    { id: "llama-local", name: "Llama local", provider: "Ollama", model: "llama3.1:8b", enabled: false, disabledReason: "Ollama is not running on localhost:11434", color: "#D1346B", tools: ["python_exec"] }
  ],

  latestBattles: [
    { id: "b-1042", taskTitle: "Compound Interest & Early Payoff", category: "Math", agents: ["Gemini Flash", "Mock Guesser", "Qwen Coder"], winner: "Gemini Flash", timeAgo: "4m ago" },
    { id: "b-1041", taskTitle: "LRU Cache Eviction Order", category: "Code", agents: ["Qwen Coder", "Gemini Flash"], winner: "Qwen Coder", timeAgo: "19m ago" },
    { id: "b-1040", taskTitle: "5xx Spike Root Endpoint", category: "File QA", agents: ["Gemini Flash", "Llama 3.3 70B", "Mock Solver"], winner: "Gemini Flash", timeAgo: "42m ago" },
    { id: "b-1039", taskTitle: "Sensor False-Positive Posterior", category: "Reasoning", agents: ["Llama 3.3 70B", "Qwen Coder"], winner: "Tie", timeAgo: "1h ago" }
  ],

  /* 3-agent math battle:
     A (Gemini Flash) uses python_exec and gets the exact $14,009.41
     B (Mock Guesser) guesses quickly without tools and is wrong ($14,688.00)
     C (Qwen Coder) uses the calculator step by step, right answer but slower */
  sampleBattleMeta: {
    taskId: "math-compound-loan",
    taskTitle: "Compound Interest & Early Payoff",
    category: "Math",
    difficulty: "Medium",
    maxSteps: 8,
    prompt: "A $24,000 loan has an annual nominal rate of 6.6% compounded monthly with fixed monthly payments of $520. After exactly 24 payments, what is the remaining principal balance rounded to the nearest cent?",
    participants: {
      A: { label: "A", realName: "Gemini Flash", model: "gemini-2.5-flash", provider: "Gemini" },
      B: { label: "B", realName: "Mock Guesser", model: "mock-guesser-v1", provider: "Mock" },
      C: { label: "C", realName: "Qwen Coder", model: "qwen/qwen-2.5-coder-32b-instruct", provider: "OpenRouter" }
    }
  },

  sampleStream: [
    { type: "battle_started", duration_ms: 0 },
    { type: "agent_started", participant_label: "A", duration_ms: 120 },
    { type: "agent_started", participant_label: "B", duration_ms: 140 },
    { type: "agent_started", participant_label: "C", duration_ms: 160 },

    { type: "model_call", participant_label: "B", step: 1,
      text: "Monthly rate is 6.6% / 12 = 0.55%. Roughly $132 interest per month on $24,000, dropping over time. Average interest is about $132 * 0.65 = $86/mo, so 24 payments reduce principal by ~$9,312. Estimating balance at $14,688.00.",
      input_tokens: 118, output_tokens: 64, duration_ms: 680, cost_usd: 0.0002 },
    { type: "model_call", participant_label: "A", step: 1,
      text: "Let me compute the exact amortization schedule in Python: monthly rate r = 0.066 / 12 = 0.0055, iterate 24 payments of $520.",
      input_tokens: 132, output_tokens: 48, duration_ms: 920, cost_usd: 0.0004 },
    { type: "tool_call", participant_label: "A", step: 2, tool: "python_exec",
      arguments: "bal = 24000.0\nr = 0.066 / 12\nfor _ in range(24):\n    bal = bal * (1 + r) - 520.0\nprint(f'{bal:.2f}')",
      duration_ms: 1150 },
    { type: "agent_finished", participant_label: "B", step: 2, final_answer: "$14,688.00",
      input_tokens: 118, output_tokens: 72, duration_ms: 1280, cost_usd: 0.0002 },
    { type: "model_call", participant_label: "C", step: 1,
      text: "I will use the closed-form remaining balance formula: B_n = P(1+r)^n - PMT * ((1+r)^n - 1) / r, where P = 24000, r = 0.0055, n = 24, PMT = 520.",
      input_tokens: 140, output_tokens: 61, duration_ms: 1520, cost_usd: 0.0005 },
    { type: "tool_result", participant_label: "A", step: 2, tool: "python_exec", ok: true, output: "14009.41", duration_ms: 1710 },
    { type: "tool_call", participant_label: "C", step: 2, tool: "calculator", arguments: "(1 + 0.0055) ** 24", duration_ms: 2040 },
    { type: "model_call", participant_label: "A", step: 3,
      text: "The loop gives 14009.41 after 24 monthly compounding cycles. Ready to submit the final answer.",
      input_tokens: 196, output_tokens: 34, duration_ms: 2310, cost_usd: 0.0006 },
    { type: "tool_result", participant_label: "C", step: 2, tool: "calculator", ok: true, output: "1.1407443547", duration_ms: 2490 },
    { type: "agent_finished", participant_label: "A", step: 3, final_answer: "$14,009.41",
      input_tokens: 196, output_tokens: 46, duration_ms: 2680, cost_usd: 0.0006 },
    { type: "tool_call", participant_label: "C", step: 3, tool: "calculator",
      arguments: "24000 * 1.1407443547 - 520 * (1.1407443547 - 1) / 0.0055", duration_ms: 3120 },
    { type: "tool_result", participant_label: "C", step: 3, tool: "calculator", ok: true, output: "14009.40928", duration_ms: 3460 },
    { type: "model_call", participant_label: "C", step: 4,
      text: "Rounding 14009.40928 to the nearest cent yields $14,009.41.",
      input_tokens: 248, output_tokens: 29, duration_ms: 3890, cost_usd: 0.0009 },
    { type: "agent_finished", participant_label: "C", step: 4, final_answer: "$14,009.41",
      input_tokens: 248, output_tokens: 41, duration_ms: 4120, cost_usd: 0.0009 },
    { type: "judging_started", duration_ms: 4400 },
    { type: "judge_result", duration_ms: 5200, winner_label: "A",
      verdicts: {
        A: { score: 98, passed: true, reason: "Exact numeric match ($14,009.41). Verified with python_exec in 3 steps, the fastest correct finish (2.68s) and the lowest cost among correct answers." },
        B: { score: 28, passed: false, reason: "Incorrect balance ($14,688.00 vs expected $14,009.41). Relied on a rough mental approximation instead of computing monthly compounding." },
        C: { score: 91, passed: true, reason: "Exact numeric match ($14,009.41) using the closed-form formula and the calculator, but it needed 4 steps and 4.12s." }
      } },
    { type: "battle_finished", duration_ms: 5300 }
  ],

  leaderboard: {}
};

/* Leaderboard rows are built from compact tuples so the numbers stay consistent.
   tuple: [elo, battles, wins, losses, ties, avgScore, avgTime(s), avgCost($), voteWinRate(%)] */
(function () {
  var F = window.FIXTURES;
  var byId = {};
  F.agents.forEach(function (a) { byId[a.id] = a; });

  var raw = {
    All: {
      "gemini-flash": [1642, 48, 34, 9, 5, 91.4, 3.1, 0.0007, 68.2],
      "qwen-coder": [1618, 44, 29, 10, 5, 89.2, 4.4, 0.0011, 63.5],
      "llama-33-70b": [1584, 46, 26, 15, 5, 84.6, 2.3, 0.0006, 58.0],
      "mock-solver": [1541, 36, 20, 13, 3, 82.0, 1.4, 0.0001, 52.5],
      "llama-local": [1495, 31, 12, 16, 3, 76.8, 6.8, 0, 41.2],
      "mock-slow": [1428, 34, 13, 18, 3, 70.3, 9.2, 0.0001, 35.0],
      "mock-guesser": [1312, 40, 5, 32, 3, 41.2, 1.1, 0.0001, 14.0]
    },
    Math: {
      "gemini-flash": [1668, 14, 11, 2, 1, 94.1, 2.9, 0.0006, 74.0],
      "qwen-coder": [1630, 13, 9, 3, 1, 90.8, 4.1, 0.0010, 66.7],
      "mock-solver": [1590, 11, 7, 3, 1, 92.0, 1.3, 0.0001, 60.0],
      "llama-33-70b": [1540, 12, 6, 5, 1, 81.2, 2.1, 0.0005, 51.2],
      "llama-local": [1512, 9, 5, 3, 1, 80.5, 6.4, 0, 52.0],
      "mock-slow": [1447, 10, 4, 5, 1, 72.0, 9.0, 0.0001, 38.0],
      "mock-guesser": [1290, 11, 1, 9, 1, 36.4, 1.0, 0.0001, 10.5]
    },
    Code: {
      "qwen-coder": [1675, 14, 11, 2, 1, 95.2, 3.9, 0.0011, 75.5],
      "gemini-flash": [1644, 13, 9, 3, 1, 91.6, 3.0, 0.0007, 68.0],
      "llama-33-70b": [1562, 12, 6, 5, 1, 83.0, 2.2, 0.0006, 53.8],
      "mock-solver": [1530, 8, 4, 3, 1, 78.4, 1.5, 0.0001, 48.0],
      "llama-local": [1480, 9, 3, 5, 1, 74.2, 7.1, 0, 38.0],
      "mock-slow": [1415, 9, 3, 5, 1, 68.0, 9.4, 0.0001, 33.0],
      "mock-guesser": [1304, 10, 1, 8, 1, 39.0, 1.1, 0.0001, 12.0]
    },
    "File QA": {
      "gemini-flash": [1638, 11, 8, 2, 1, 90.5, 3.4, 0.0008, 70.0],
      "llama-33-70b": [1601, 12, 8, 3, 1, 87.8, 2.5, 0.0007, 64.2],
      "qwen-coder": [1574, 9, 5, 3, 1, 85.1, 4.8, 0.0012, 56.0],
      "mock-solver": [1520, 9, 4, 4, 1, 80.0, 1.4, 0.0001, 50.0],
      "llama-local": [1465, 6, 2, 4, 0, 73.0, 6.9, 0, 35.0],
      "mock-slow": [1420, 8, 3, 4, 1, 71.5, 9.1, 0.0001, 36.0],
      "mock-guesser": [1326, 10, 2, 7, 1, 45.8, 1.2, 0.0001, 18.0]
    },
    Reasoning: {
      "gemini-flash": [1618, 10, 6, 2, 2, 88.9, 3.2, 0.0007, 62.5],
      "llama-33-70b": [1612, 10, 6, 2, 2, 87.4, 2.4, 0.0006, 63.0],
      "qwen-coder": [1582, 8, 4, 2, 2, 84.7, 4.9, 0.0011, 55.0],
      "mock-solver": [1545, 8, 5, 2, 1, 83.0, 1.3, 0.0001, 54.0],
      "llama-local": [1478, 7, 2, 4, 1, 75.5, 6.7, 0, 36.0],
      "mock-slow": [1432, 7, 3, 3, 1, 70.0, 9.3, 0.0001, 34.0],
      "mock-guesser": [1328, 9, 1, 8, 0, 44.0, 1.1, 0.0001, 15.5]
    }
  };

  Object.keys(raw).forEach(function (cat) {
    F.leaderboard[cat] = Object.keys(raw[cat]).map(function (id) {
      var t = raw[cat][id];
      var a = byId[id];
      return {
        id: id, name: a.name, provider: a.provider, color: a.color,
        elo: t[0], battles: t[1], wins: t[2], losses: t[3], ties: t[4],
        winRate: Math.round((t[2] / t[1]) * 1000) / 10,
        avgScore: t[5], avgTime: t[6], avgCost: t[7], voteWinRate: t[8]
      };
    }).sort(function (x, y) { return y.elo - x.elo; });
  });
})();

/* Worst-case data for dev checks: open arena.html?worst=1 or battle.html?worst=1.
   Values are long but realistic: a 105-char task title, a 4,000-char tool output,
   a 990-char prompt, four lanes, a missing text field, an error and an empty answer. */
(function () {
  var F = window.FIXTURES;

  var longTitle = "Reconcile the Q3 2026 EMEA regional revenue ledger against the audited statements and list every mismatch";

  var longPrompt = "Inspect data/q3_2026_emea_ledger.csv and docs/audited_statements_q3.txt. For every region, compare the booked revenue in the ledger with the audited figure, convert all values to EUR using the rates in data/fx_rates.csv (use the rate of the last business day of each month), and report every mismatch larger than 0.5 percent. Return a table with columns region, ledger_eur, audited_eur, difference_eur and difference_pct, sorted by absolute difference. If a region appears in only one of the two sources, list it separately under the heading unmatched. Do not round intermediate values; round only the final table to two decimals. Explain in one short paragraph which three regions explain most of the total gap, and state whether the gap is explained by currency conversion or by missing invoices. If the files disagree on the number of regions, say so before the table. ";
  longPrompt = longPrompt + longPrompt.slice(0, 120);

  var lines = ["month  opening_balance  interest  payment  closing_balance"];
  var bal = 24000;
  for (var i = 1; i <= 24; i++) {
    var interest = bal * 0.0055;
    var close = bal + interest - 520;
    lines.push(("0" + i).slice(-2) + "     " + bal.toFixed(2) + "      " + interest.toFixed(2) + "    520.00   " + close.toFixed(2));
    bal = close;
  }
  var bigOutput = lines.join("\n");
  while (bigOutput.length < 4000) {
    bigOutput += "\nrow " + (bigOutput.length % 997) + " checksum ok " + (bigOutput.length * 7919 % 100003);
  }
  bigOutput = bigOutput.slice(0, 4000);

  var traceback = "Traceback (most recent call last):\n  File \"<sandbox>\", line 14, in <module>\n    ledger = pd.read_csv('data/q3_2026_emea_ledger.csv', encoding='utf-8')\n  File \"/usr/lib/python3/site-packages/pandas/io/parsers/readers.py\", line 912, in read_csv\n    return _read(filepath_or_buffer, kwds)\nUnicodeDecodeError: 'utf-8' codec can't decode byte 0xe9 in position 4721: invalid continuation byte. The file is probably encoded as latin-1 (ISO-8859-1), re-run with encoding='latin-1'.";

  F.worst = {
    tasks: [
      { id: "w-long", title: longTitle, category: "File QA", difficulty: "Hard", checkType: "judge only", prompt: longPrompt },
      { id: "w-short", title: "Sum", category: "Math", difficulty: "Easy", checkType: "exact", prompt: "1+1?" },
      { id: "w-tr", title: "Türkçe özetleme: 2026 üçüncü çeyrek bölgesel gelir tablosu 📊", category: "Reasoning", difficulty: "Medium", checkType: "judge only", prompt: "Aşağıdaki gelir tablosunu iki cümleyle özetle ve en çok düşüş yaşayan bölgeyi belirt. Rakamları değiştirme." },
      { id: "w-code", title: "Parse supercalifragilistic_internal_service_configuration_manifest_v2.yaml", category: "Code", difficulty: "Medium", checkType: "regex", prompt: "Load supercalifragilistic_internal_service_configuration_manifest_v2.yaml and print the value of services.payments.retry.max_attempts." }
    ],
    agents: [
      { id: "w1", name: "Mixtral 8x22B Instruct v0.1 community fine-tune", provider: "OpenRouter", model: "mistralai/mixtral-8x22b-instruct-v0.1-community-finetune-q4", enabled: true, tools: ["python_exec"] },
      { id: "w2", name: "Gemini Flash", provider: "Gemini", model: "gemini-2.5-flash", enabled: true, tools: ["python_exec"] },
      { id: "w3", name: "Llama local", provider: "Ollama", model: "llama3.1:8b", enabled: false, disabledReason: "Ollama is not running on localhost:11434, start it with ollama serve and reload this page", tools: ["python_exec"] },
      { id: "w4", name: "Mock Solver", provider: "Mock", model: "mock-solver-v1", enabled: true, tools: ["calculator"] },
      { id: "w5", name: "Qwen Coder", provider: "OpenRouter", model: "qwen/qwen-2.5-coder-32b-instruct", enabled: true, tools: ["python_exec"] }
    ],
    battleMeta: {
      taskId: "w-long",
      taskTitle: longTitle,
      category: "File QA",
      difficulty: "Hard",
      maxSteps: 8,
      prompt: longPrompt,
      participants: {
        A: { label: "A", realName: "Mixtral 8x22B Instruct v0.1 community fine-tune", model: "mistralai/mixtral-8x22b-instruct-v0.1-community-finetune-q4", provider: "OpenRouter" },
        B: { label: "B", realName: "Llama local", model: "llama3.1:8b", provider: "Ollama" },
        C: { label: "C", realName: "Mock Solver", model: "mock-solver-v1", provider: "Mock" },
        D: { label: "D", realName: "Gemini Flash", model: "gemini-2.5-flash", provider: "Gemini" }
      }
    },
    stream: [
      { type: "battle_started", duration_ms: 0 },
      { type: "agent_started", participant_label: "A", duration_ms: 110 },
      { type: "agent_started", participant_label: "B", duration_ms: 120 },
      { type: "agent_started", participant_label: "C", duration_ms: 130 },
      { type: "agent_started", participant_label: "D", duration_ms: 140 },
      { type: "model_call", participant_label: "A", step: 1,
        text: "I will start by loading both files with pandas, normalising the region names (the audited statement uses full names such as 'Germany, Austria and Switzerland' while the ledger uses short codes like DACH), converting every value to EUR with the month-end rate from fx_rates.csv, and then joining the two tables on the normalised region key before computing the differences in absolute and percentage terms.",
        input_tokens: 41212, output_tokens: 1388, duration_ms: 900, cost_usd: 0.0412 },
      { type: "model_call", participant_label: "B", step: 1, text: null, input_tokens: 9120, output_tokens: 12, duration_ms: 1000, cost_usd: 0 },
      { type: "tool_call", participant_label: "B", step: 2, tool: "python_exec",
        arguments: "import pandas as pd\nledger = pd.read_csv('data/q3_2026_emea_ledger.csv', encoding='utf-8')\nprint(ledger.head())", duration_ms: 1300 },
      { type: "model_call", participant_label: "C", step: 1, text: "OK", input_tokens: 80, output_tokens: 2, duration_ms: 1400, cost_usd: 0.0001 },
      { type: "agent_finished", participant_label: "D", step: 1, final_answer: "", input_tokens: 300, output_tokens: 0, duration_ms: 1500, cost_usd: 0.0001 },
      { type: "tool_call", participant_label: "A", step: 2, tool: "python_exec",
        arguments: "import pandas as pd\nledger = pd.read_csv('data/q3_2026_emea_ledger.csv', encoding='latin-1')\naudited = parse_audited('docs/audited_statements_q3.txt')\nfx = pd.read_csv('data/fx_rates.csv', parse_dates=['date'])\nmonth_end = fx.sort_values('date').groupby([fx.date.dt.to_period('M'), 'currency']).tail(1)\nledger['eur'] = ledger.apply(lambda r: r.amount * rate(month_end, r.currency, r.month), axis=1)\nmerged = ledger.groupby('region').eur.sum().to_frame('ledger_eur').join(audited.set_index('region').eur.rename('audited_eur'), how='outer')\nmerged['difference_eur'] = merged.ledger_eur - merged.audited_eur\nmerged['difference_pct'] = merged.difference_eur / merged.audited_eur * 100\nprint(merged.sort_values('difference_eur', key=abs, ascending=False).round(2).to_string())", duration_ms: 1700 },
      { type: "tool_result", participant_label: "B", step: 2, tool: "python_exec", ok: false, output: traceback, duration_ms: 2100 },
      { type: "agent_error", participant_label: "B", error: "Agent stopped after a failed tool call: UnicodeDecodeError while reading data/q3_2026_emea_ledger.csv. The model returned no further action, so the run ended without an answer.", duration_ms: 2400 },
      { type: "tool_result", participant_label: "A", step: 2, tool: "python_exec", ok: true, output: bigOutput, duration_ms: 2800 },
      { type: "agent_finished", participant_label: "C", step: 2, final_answer: "42", input_tokens: 120, output_tokens: 4, duration_ms: 3000, cost_usd: 0.0001 },
      { type: "model_call", participant_label: "A", step: 3,
        text: "The merged table shows three regions with a gap above 0.5 percent: DACH, Nordics and Iberia. Together they explain 81 percent of the total difference, and in each case the difference matches unbilled invoices rather than the conversion rate.",
        input_tokens: 45870, output_tokens: 402, duration_ms: 3600, cost_usd: 0.0431 },
      { type: "agent_finished", participant_label: "A", step: 3,
        final_answer: "DACH, Nordics and Iberia explain 81% of the gap (EUR 412,380.55 of EUR 509,100.20). The gap comes from missing invoices, not from currency conversion.",
        input_tokens: 45870, output_tokens: 410, duration_ms: 3800, cost_usd: 0.0431 },
      { type: "judging_started", duration_ms: 4000 },
      { type: "judge_result", duration_ms: 4800, winner_label: "A",
        verdicts: {
          A: { score: 94, passed: true, reason: "Complete table, correct unmatched handling and a correct explanation of the gap. Lost points for not stating that the two files disagree on the number of regions, as the task asked, before the table." },
          B: { score: 0, passed: false, reason: "No answer. The agent failed to read the ledger: the first read raised a UnicodeDecodeError and it never retried with another file encoding." },
          C: { score: 3, passed: false, reason: "Answered 42 without opening either file." },
          D: { score: 0, passed: false, reason: "Returned an empty answer." }
        } },
      { type: "battle_finished", duration_ms: 4900 }
    ]
  };
})();

/* BEGIN arena-reference (generated by scripts/fetch_arena_data.py, do not edit) */
/* Data: LMArena (lmarena.ai), CC BY 4.0. Prompts: Arena-Hard-Auto v0.1, Apache-2.0. */
window.FIXTURES.arenaReference = {"publishDate":"2026-11-22","source":{"name":"LMArena (lmarena.ai)","url":"https://huggingface.co/datasets/lmarena-ai/leaderboard-dataset","license":"CC BY 4.0","attribution":"Data: LMArena (lmarena.ai), CC BY 4.0"},"dates":{"agent":"2026-11-22","text":"2026-11-22","webdev":"2026-11-23"},"agent":[{"rank":1,"model":"Claude Fable 5.2 (Max)","org":"anthropic","score":0.274437,"lo":0.244437,"hi":0.304437,"obs":2888793,"cost":9.148133,"tokens":127542.0},{"rank":2,"model":"Claude Opus 5.5 (Max)","org":"anthropic","score":0.191172,"lo":0.17051,"hi":0.211833,"obs":2733427,"cost":5.794006,"tokens":117869.5},{"rank":3,"model":"Gemini 4 Neon (High)","org":"google","score":0.182887,"lo":0.15785,"hi":0.207924,"obs":898906,"cost":2.484428,"tokens":58326.0},{"rank":4,"model":"Gemini 4 Carbon (High)","org":"google","score":0.161271,"lo":0.154385,"hi":0.168157,"obs":10125022,"cost":1.353253,"tokens":44878.0},{"rank":5,"model":"Claude Sonnet 5.5 (Max)","org":"anthropic","score":0.152078,"lo":0.123053,"hi":0.181104,"obs":1355103,"cost":3.948568,"tokens":169179.0},{"rank":6,"model":"GPT-6 Astra (Max)","org":"openai","score":0.146448,"lo":0.126009,"hi":0.166888,"obs":1447376,"cost":4.767679,"tokens":31361.0},{"rank":7,"model":"GPT-6.2 Astra (Max)","org":"openai","score":0.139125,"lo":0.110093,"hi":0.168156,"obs":1232954,"cost":3.343384,"tokens":35613.0},{"rank":8,"model":"Claude Opus 5.5 (High)","org":"anthropic","score":0.138609,"lo":0.127949,"hi":0.149269,"obs":6482858,"cost":1.933518,"tokens":31700.5},{"rank":9,"model":"Gemini 4 Hydrogen (High)","org":"google","score":0.1359,"lo":0.118287,"hi":0.153512,"obs":1983321,"cost":1.497274,"tokens":63438.0},{"rank":10,"model":"Claude Fable 5.1 (Max)","org":"anthropic","score":0.131473,"lo":0.110647,"hi":0.152299,"obs":2479147,"cost":7.262481,"tokens":56803.0},{"rank":11,"model":"GPT-6.2 Sol (Max)","org":"openai","score":0.112779,"lo":0.087143,"hi":0.138415,"obs":1781511,"cost":1.019033,"tokens":38574.0},{"rank":12,"model":"GPT-6.1 Sol (Max)","org":"openai","score":0.11017,"lo":0.098782,"hi":0.121559,"obs":3540631,"cost":0.989124,"tokens":32773.5},{"rank":13,"model":"GPT-6.1 Terra (Max)","org":"openai","score":0.104452,"lo":0.093112,"hi":0.115793,"obs":11344888,"cost":0.82695,"tokens":45724.0},{"rank":14,"model":"Gemini 4 Argon (High)","org":"google","score":0.102527,"lo":0.093003,"hi":0.112051,"obs":6707947,"cost":0.785136,"tokens":26357.0},{"rank":15,"model":"GPT-6.1 Sol (Medium)","org":"openai","score":0.082146,"lo":0.072272,"hi":0.092019,"obs":3493491,"cost":0.378709,"tokens":9391.0},{"rank":16,"model":"Muse Wonder Full (Max)","org":"meta","score":0.080391,"lo":0.070992,"hi":0.08979,"obs":5739347,"cost":null,"tokens":null},{"rank":17,"model":"Claude Sonnet 5.5 (High)","org":"anthropic","score":0.07875,"lo":0.059104,"hi":0.098396,"obs":1810508,"cost":0.752593,"tokens":20513.5},{"rank":18,"model":"Qwen4-Max (xHigh)","org":"alibaba","score":0.073035,"lo":0.059536,"hi":0.086534,"obs":1724606,"cost":1.154485,"tokens":41410.0},{"rank":19,"model":"GPT-6 Sol (Max)","org":"openai","score":0.064592,"lo":0.049014,"hi":0.08017,"obs":3627427,"cost":1.74664,"tokens":38690.0},{"rank":20,"model":"Claude Opus 5 (Max)","org":"anthropic","score":0.061716,"lo":0.04865,"hi":0.074782,"obs":4786835,"cost":4.35691,"tokens":58269.0},{"rank":21,"model":"Hy4","org":"tencent","score":0.060908,"lo":0.04891,"hi":0.072906,"obs":4085567,"cost":0.447036,"tokens":49604.5},{"rank":22,"model":"Claude Fable 5 (High)","org":"anthropic","score":0.060854,"lo":0.048627,"hi":0.073081,"obs":3626172,"cost":3.567587,"tokens":23997.0},{"rank":23,"model":"GPT-6.1 Terra (Medium)","org":"openai","score":0.044693,"lo":0.039249,"hi":0.050136,"obs":9398144,"cost":0.149409,"tokens":7055.0},{"rank":24,"model":"Kimi K3.1 Pro (Max)","org":"moonshot","score":0.03923,"lo":0.027947,"hi":0.050513,"obs":6307520,"cost":null,"tokens":null},{"rank":25,"model":"GPT-5.6 Sol (xHigh)","org":"openai","score":0.034503,"lo":0.023489,"hi":0.045516,"obs":6758463,"cost":1.308535,"tokens":21297.0},{"rank":26,"model":"Gemini 3.8 Flash (High)","org":"google","score":0.015436,"lo":0.006122,"hi":0.02475,"obs":8714462,"cost":0.71709,"tokens":59199.5},{"rank":27,"model":"Inkling 2 Small","org":"thinky","score":0.013638,"lo":0.005015,"hi":0.02226,"obs":4426267,"cost":0.213312,"tokens":43156.0},{"rank":28,"model":"Grok 4.7 (xHigh)","org":"xai","score":0.012839,"lo":-0.00251,"hi":0.028189,"obs":3825226,"cost":2.882018,"tokens":66776.5},{"rank":29,"model":"Muse Spark 1.3 (Max)","org":"meta","score":0.012791,"lo":0.003755,"hi":0.021827,"obs":8988250,"cost":0.443401,"tokens":27259.0},{"rank":30,"model":"MiMo-V2.6-Pro","org":"xiaomi","score":0.010504,"lo":0.001631,"hi":0.019376,"obs":6462496,"cost":0.160568,"tokens":48195.0},{"rank":31,"model":"DeepSeek-V4.1-Flash-20261017 (Max)","org":"deepseek","score":0.006817,"lo":0.001996,"hi":0.011637,"obs":31738159,"cost":0.141082,"tokens":91043.5},{"rank":32,"model":"Claude Sonnet 5 (High)","org":"anthropic","score":0.006475,"lo":-0.005941,"hi":0.018891,"obs":5369071,"cost":1.002153,"tokens":27147.0},{"rank":33,"model":"Muse Wonder (Max)","org":"meta","score":0.003555,"lo":-0.008897,"hi":0.016007,"obs":2524754,"cost":1.08778,"tokens":21964.0},{"rank":34,"model":"GPT-6 Luna (Max)","org":"openai","score":0.003253,"lo":-0.00146,"hi":0.007966,"obs":45928829,"cost":0.079409,"tokens":41811.0},{"rank":35,"model":"GLM-5.3 (Max)","org":"zai","score":0.001911,"lo":-0.006829,"hi":0.010652,"obs":11383442,"cost":0.864702,"tokens":66888.0},{"rank":36,"model":"Kimi K3 (Max)","org":"moonshot","score":-0.001453,"lo":-0.008013,"hi":0.005107,"obs":16124899,"cost":1.043757,"tokens":26965.5},{"rank":37,"model":"GLM-5.2 (Max)","org":"zai","score":-0.003637,"lo":-0.012134,"hi":0.00486,"obs":9561479,"cost":0.947023,"tokens":54709.5},{"rank":38,"model":"Claude Haiku 5.5 (High)","org":"anthropic","score":-0.004239,"lo":-0.014767,"hi":0.006289,"obs":4874807,"cost":0.101452,"tokens":28559.25},{"rank":39,"model":"Hy4 preview","org":"tencent","score":-0.004709,"lo":-0.012144,"hi":0.002726,"obs":12906739,"cost":0.41388,"tokens":48277.0},{"rank":40,"model":"Grok 4.6 (xHigh)","org":"xai","score":-0.005066,"lo":-0.018446,"hi":0.008314,"obs":3873757,"cost":1.550787,"tokens":35700.5},{"rank":41,"model":"Qwen3.8-Max","org":"alibaba","score":-0.009937,"lo":-0.017095,"hi":-0.00278,"obs":8989830,"cost":1.190783,"tokens":48294.0},{"rank":42,"model":"Muse Ember (Max)","org":"meta","score":-0.010441,"lo":-0.02799,"hi":0.007109,"obs":1763905,"cost":0.020737,"tokens":10507.0},{"rank":43,"model":"MiMo-V2.6-Flash","org":"xiaomi","score":-0.019106,"lo":-0.029858,"hi":-0.008354,"obs":4645377,"cost":0.07746,"tokens":45565.0},{"rank":44,"model":"GPT-5.6 Terra (xHigh)","org":"openai","score":-0.025873,"lo":-0.034362,"hi":-0.017384,"obs":3994486,"cost":0.528982,"tokens":16977.0},{"rank":45,"model":"GPT-6 Luna (Medium)","org":"openai","score":-0.030745,"lo":-0.035067,"hi":-0.026424,"obs":15187422,"cost":0.023767,"tokens":9468.0},{"rank":46,"model":"Gemini 3.7 Flash (High)","org":"google","score":-0.031286,"lo":-0.040835,"hi":-0.021736,"obs":6195839,"cost":0.492217,"tokens":38502.0},{"rank":47,"model":"GLM-5.3-Flash","org":"zai","score":-0.037806,"lo":-0.045387,"hi":-0.030225,"obs":13971636,"cost":0.141677,"tokens":46958.75},{"rank":48,"model":"MiniMax-M3.1-Flash","org":"minimax","score":-0.039733,"lo":-0.05404,"hi":-0.025425,"obs":3402522,"cost":0.20373,"tokens":68292.0},{"rank":49,"model":"Qwen3.8-Flash-Next","org":"alibaba","score":-0.046762,"lo":-0.054564,"hi":-0.03896,"obs":17649281,"cost":0.217955,"tokens":64706.5},{"rank":50,"model":"Step 5 Preview","org":"stepfun","score":-0.051509,"lo":-0.065621,"hi":-0.037397,"obs":2960163,"cost":0.587794,"tokens":41959.333333},{"rank":51,"model":"Qwen3.8-27B","org":"alibaba","score":-0.055264,"lo":-0.065282,"hi":-0.045247,"obs":8472773,"cost":0.430464,"tokens":55689.0},{"rank":52,"model":"Gemini 3.1 Pro Preview","org":"google","score":-0.056135,"lo":-0.073679,"hi":-0.038591,"obs":3000921,"cost":0.673107,"tokens":13679.0},{"rank":53,"model":"Mistral Large 4","org":"mistral","score":-0.062359,"lo":-0.082338,"hi":-0.04238,"obs":611671,"cost":0.276833,"tokens":23156.5},{"rank":54,"model":"GPT-6 Luna (Low)","org":"openai","score":-0.066375,"lo":-0.073162,"hi":-0.059587,"obs":4376909,"cost":0.009166,"tokens":3682.5},{"rank":55,"model":"Inkling 2 Mini","org":"thinky","score":-0.077387,"lo":-0.105081,"hi":-0.049693,"obs":528324,"cost":0.142289,"tokens":55337.0},{"rank":56,"model":"Qwen3.7-Max","org":"alibaba","score":-0.085013,"lo":-0.098599,"hi":-0.071428,"obs":2323762,"cost":0.243416,"tokens":15367.0},{"rank":57,"model":"Hy3","org":"tencent","score":-0.087024,"lo":-0.102633,"hi":-0.071416,"obs":1249282,"cost":0.078434,"tokens":32283.0},{"rank":58,"model":"Muse Spark 1.2 (xHigh)","org":"meta","score":-0.087615,"lo":-0.097119,"hi":-0.078111,"obs":3914215,"cost":0.422869,"tokens":26953.0},{"rank":59,"model":"Muse Spark 1.1","org":"meta","score":-0.090802,"lo":-0.097591,"hi":-0.084014,"obs":8342819,"cost":null,"tokens":null},{"rank":60,"model":"Qwen3.7-Plus","org":"alibaba","score":-0.091895,"lo":-0.108504,"hi":-0.075287,"obs":1335727,"cost":0.183787,"tokens":16907.5},{"rank":61,"model":"Beam 1.0 501B A23B","org":"reflection","score":-0.095413,"lo":-0.126,"hi":-0.064825,"obs":700745,"cost":null,"tokens":15788.0},{"rank":62,"model":"MiniMax-M3","org":"minimax","score":-0.10452,"lo":-0.116495,"hi":-0.092544,"obs":3883771,"cost":0.383085,"tokens":24135.5},{"rank":63,"model":"Spark-X2.6","org":"synlan","score":-0.123443,"lo":-0.134739,"hi":-0.112147,"obs":2281512,"cost":0.077791,"tokens":28048.0},{"rank":64,"model":"Mistral Medium 3.5","org":"mistral","score":-0.143196,"lo":-0.160814,"hi":-0.125578,"obs":671662,"cost":0.297206,"tokens":18497.0},{"rank":65,"model":"Nemotron 3 Ultra","org":"nvidia","score":-0.165615,"lo":-0.198517,"hi":-0.132712,"obs":264719,"cost":0.136222,"tokens":8842.0},{"rank":66,"model":"NVIDIA-Nemotron-3.5-Super-VL-120B-A12B (NVFP4)","org":"nvidia","score":-0.176922,"lo":-0.185488,"hi":-0.168357,"obs":3859617,"cost":null,"tokens":14850.0},{"rank":67,"model":"Inkling-Small","org":"thinky","score":-0.181727,"lo":-0.202123,"hi":-0.161331,"obs":566672,"cost":0.119363,"tokens":20259.5},{"rank":68,"model":"Inkling","org":"thinky","score":-0.185439,"lo":-0.201533,"hi":-0.169345,"obs":1726044,"cost":0.204554,"tokens":7986.5},{"rank":69,"model":"Solar Pro 4","org":"upstage","score":-0.240491,"lo":-0.264122,"hi":-0.21686,"obs":592768,"cost":0.046011,"tokens":15872.0}],"text":[{"rank":1,"model":"Gemini 4 Carbon (High)","org":"google","score":1538.873366,"lo":1529.316314,"hi":1548.430417,"obs":4255},{"rank":2,"model":"Gemini 4 Argon (High)","org":"google","score":1527.670745,"lo":1522.676169,"hi":1532.665322,"obs":28856},{"rank":3,"model":"Gemini 4 Neon (High)","org":"google","score":1522.889691,"lo":1514.461562,"hi":1531.317819,"obs":5611},{"rank":4,"model":"Claude Opus 5.5 (High)","org":"anthropic","score":1514.11828,"lo":1508.48139,"hi":1519.75517,"obs":18959},{"rank":5,"model":"Claude Fable 5.1 (Max)","org":"anthropic","score":1511.770316,"lo":1506.501545,"hi":1517.039086,"obs":22920},{"rank":6,"model":"Claude Opus 5 (Max)","org":"anthropic","score":1506.179536,"lo":1501.490263,"hi":1510.868809,"obs":35495},{"rank":7,"model":"Muse Wonder (Max)","org":"meta","score":1503.661974,"lo":1498.005289,"hi":1509.318658,"obs":17102},{"rank":8,"model":"Claude Opus 5 (High)","org":"anthropic","score":1502.194794,"lo":1498.586737,"hi":1505.802851,"obs":73350},{"rank":9,"model":"Gemini 4 Hydrogen (High)","org":"google","score":1502.145123,"lo":1493.204068,"hi":1511.086177,"obs":4737},{"rank":10,"model":"Claude Opus 4.6 (High)","org":"anthropic","score":1501.527502,"lo":1498.290473,"hi":1504.76453,"obs":84109},{"rank":11,"model":"Gemini 3.8 Flash (High)","org":"google","score":1500.880349,"lo":1496.894018,"hi":1504.866681,"obs":76031},{"rank":12,"model":"Claude Opus 4.6","org":"anthropic","score":1496.789247,"lo":1493.622754,"hi":1499.955739,"obs":88895},{"rank":13,"model":"Muse Spark 1.3 (Max)","org":"meta","score":1492.902228,"lo":1488.143047,"hi":1497.661408,"obs":31093},{"rank":14,"model":"MiMo-V2.6-Pro","org":"xiaomi","score":1492.869724,"lo":1483.428203,"hi":1502.311244,"obs":4047},{"rank":15,"model":"Claude Fable 5 (High)","org":"anthropic","score":1491.755218,"lo":1487.573059,"hi":1495.937376,"obs":45277},{"rank":16,"model":"Claude Opus 4.7 (High)","org":"anthropic","score":1489.828819,"lo":1486.074516,"hi":1493.583123,"obs":64030},{"rank":17,"model":"Gemini 3.7 Flash (High)","org":"google","score":1489.140022,"lo":1484.461514,"hi":1493.81853,"obs":33059},{"rank":18,"model":"Qwen3.8-Max","org":"alibaba","score":1484.913844,"lo":1480.529171,"hi":1489.298516,"obs":41147},{"rank":19,"model":"Muse Spark 1.2 (xHigh)","org":"meta","score":1483.516803,"lo":1478.103327,"hi":1488.93028,"obs":18973},{"rank":20,"model":"Claude Opus 4.7","org":"anthropic","score":1483.373761,"lo":1479.609561,"hi":1487.13796,"obs":65114},{"rank":21,"model":"Gemini 3.5 Flash (High)","org":"google","score":1482.809521,"lo":1478.919331,"hi":1486.69971,"obs":47406},{"rank":22,"model":"Gemini 3.1 Pro Preview","org":"google","score":1480.00539,"lo":1477.092731,"hi":1482.91805,"obs":131773},{"rank":23,"model":"Gemini 3 Pro","org":"google","score":1479.731648,"lo":1475.957978,"hi":1483.505317,"obs":41794},{"rank":24,"model":"Gemini 3.6 Flash (High)","org":"google","score":1479.297113,"lo":1474.874577,"hi":1483.719649,"obs":35239},{"rank":25,"model":"Muse Spark 1.1","org":"meta","score":1479.180124,"lo":1475.034919,"hi":1483.325328,"obs":45294},{"rank":26,"model":"Gemini 3.5 Flash (Medium)","org":"google","score":1477.722343,"lo":1473.573262,"hi":1481.871423,"obs":46115},{"rank":27,"model":"Claude Fable 5.2 (Max)","org":"anthropic","score":1477.223949,"lo":1468.846595,"hi":1485.601303,"obs":5842},{"rank":28,"model":"Kimi K3 (Max)","org":"moonshot","score":1474.776148,"lo":1470.635445,"hi":1478.916851,"obs":45111},{"rank":29,"model":"Qwen3.7-Max-Preview","org":"alibaba","score":1474.750025,"lo":1465.022054,"hi":1484.477996,"obs":3888},{"rank":30,"model":"GLM-5.3 (Max)","org":"zai","score":1474.571642,"lo":1470.059439,"hi":1479.083845,"obs":35486},{"rank":31,"model":"Muse Spark","org":"meta","score":1474.418382,"lo":1468.679147,"hi":1480.157618,"obs":13959},{"rank":32,"model":"GLM-5.3-Flash","org":"zai","score":1471.739804,"lo":1467.475973,"hi":1476.003636,"obs":57426},{"rank":33,"model":"Qwen3.5-Max-Preview","org":"alibaba","score":1471.035251,"lo":1466.165288,"hi":1475.905214,"obs":22356},{"rank":34,"model":"GPT-5.5 (High)","org":"openai","score":1470.9785,"lo":1467.277838,"hi":1474.679162,"obs":68052},{"rank":35,"model":"GLM-5.2 (Max)","org":"zai","score":1469.50347,"lo":1465.450983,"hi":1473.555958,"obs":53923},{"rank":36,"model":"Claude Sonnet 5.5 (xHigh)","org":"anthropic","score":1469.361074,"lo":1463.736119,"hi":1474.986028,"obs":17616},{"rank":37,"model":"GPT-5.4 (High)","org":"openai","score":1468.833367,"lo":1465.084769,"hi":1472.581965,"obs":63892},{"rank":38,"model":"ERNIE 5.1","org":"baidu","score":1468.045364,"lo":1463.519835,"hi":1472.570893,"obs":38911},{"rank":39,"model":"GPT-5.5","org":"openai","score":1466.233722,"lo":1462.560973,"hi":1469.906471,"obs":69649},{"rank":40,"model":"Gemini 3 Flash","org":"google","score":1465.936856,"lo":1461.613397,"hi":1470.260315,"obs":31096},{"rank":41,"model":"MiMo-V2.5-Pro","org":"xiaomi","score":1463.92609,"lo":1460.412885,"hi":1467.439295,"obs":76445},{"rank":42,"model":"DeepSeek-V4.1-Flash-20260910 (Max)","org":"deepseek","score":1462.785656,"lo":1456.663485,"hi":1468.907826,"obs":13471},{"rank":43,"model":"GLM-5.1","org":"zai","score":1462.280876,"lo":1458.771346,"hi":1465.790406,"obs":66739},{"rank":44,"model":"Claude Opus 4.8 (High)","org":"anthropic","score":1461.52121,"lo":1457.637083,"hi":1465.405336,"obs":62886},{"rank":45,"model":"Kimi K3.1 Pro (Max)","org":"moonshot","score":1458.934117,"lo":1451.125428,"hi":1466.742806,"obs":7378},{"rank":46,"model":"Gemini 2.5 Pro","org":"google","score":1457.836193,"lo":1455.39653,"hi":1460.275857,"obs":124637},{"rank":47,"model":"Claude Sonnet 4.6","org":"anthropic","score":1457.721576,"lo":1454.216781,"hi":1461.22637,"obs":69770},{"rank":48,"model":"GPT-5.6 Sol (xHigh)","org":"openai","score":1457.404569,"lo":1453.161411,"hi":1461.647727,"obs":43730},{"rank":49,"model":"Kimi K2.6","org":"moonshot","score":1455.516708,"lo":1451.093565,"hi":1459.939852,"obs":39419},{"rank":50,"model":"Qwen3.7-Plus","org":"alibaba","score":1454.368789,"lo":1450.031093,"hi":1458.706485,"obs":41156}],"webdev":[{"rank":1,"model":"Claude Fable 5.2 (xHigh)","org":"anthropic","score":1821.65433,"lo":1806.307051,"hi":1837.001609,"obs":2159},{"rank":2,"model":"Claude Opus 5.5 (Max)","org":"anthropic","score":1820.352134,"lo":1809.618606,"hi":1831.085662,"obs":5121},{"rank":3,"model":"Claude Sonnet 5.5 (xHigh)","org":"anthropic","score":1772.644766,"lo":1763.516405,"hi":1781.773127,"obs":6973},{"rank":4,"model":"Gemini 4 Carbon (High)","org":"google","score":1768.977271,"lo":1753.56726,"hi":1784.387281,"obs":2091},{"rank":5,"model":"Gemini 4 Neon (xHigh)","org":"google","score":1765.27387,"lo":1751.621204,"hi":1778.926537,"obs":2308},{"rank":6,"model":"GPT-6 Astra (Max)","org":"openai","score":1763.644715,"lo":1755.587895,"hi":1771.701536,"obs":9541},{"rank":7,"model":"GPT-6.2 Astra (Max)","org":"openai","score":1760.672767,"lo":1746.317236,"hi":1775.028298,"obs":2170},{"rank":8,"model":"GPT-6.2 Sol (Max)","org":"openai","score":1754.823286,"lo":1740.973974,"hi":1768.672598,"obs":2336},{"rank":9,"model":"Qwen4-Max (xHigh)","org":"alibaba","score":1752.14421,"lo":1736.603539,"hi":1767.68488,"obs":1794},{"rank":10,"model":"GPT-6.1 Sol (Max)","org":"openai","score":1744.730552,"lo":1735.73374,"hi":1753.727365,"obs":6737},{"rank":11,"model":"Claude Fable 5.1 (Max)","org":"anthropic","score":1741.811056,"lo":1734.283266,"hi":1749.338846,"obs":10805},{"rank":12,"model":"Muse Wonder Full (Max)","org":"meta","score":1723.512327,"lo":1709.055859,"hi":1737.968796,"obs":2049},{"rank":13,"model":"Claude Sonnet 5.5 (High)","org":"anthropic","score":1715.418122,"lo":1707.565621,"hi":1723.270623,"obs":9129},{"rank":14,"model":"Gemini 4 Hydrogen (xHigh)","org":"google","score":1701.419619,"lo":1687.146274,"hi":1715.692964,"obs":2012},{"rank":15,"model":"Claude Opus 5 (Max)","org":"anthropic","score":1691.577935,"lo":1685.483722,"hi":1697.672148,"obs":19435},{"rank":16,"model":"GPT-6.1 Terra (Max)","org":"openai","score":1686.26459,"lo":1676.939607,"hi":1695.589573,"obs":5462},{"rank":17,"model":"Kimi K3.1 Pro (Max)","org":"moonshot","score":1682.891111,"lo":1674.056059,"hi":1691.726162,"obs":6207},{"rank":18,"model":"Gemini 4 Argon (High)","org":"google","score":1682.060269,"lo":1673.254986,"hi":1690.865552,"obs":6227},{"rank":19,"model":"GPT-6 Sol (Max)","org":"openai","score":1674.532328,"lo":1666.760811,"hi":1682.303845,"obs":8574},{"rank":20,"model":"Qwen3.8-Max (0902)","org":"alibaba","score":1672.872845,"lo":1667.045513,"hi":1678.700178,"obs":26061},{"rank":21,"model":"Qwen3.8-Max","org":"alibaba","score":1670.527783,"lo":1658.404914,"hi":1682.650653,"obs":3351},{"rank":22,"model":"DeepSeek-V4.1-Flash-20261017 (Max)","org":"deepseek","score":1658.553766,"lo":1652.248917,"hi":1664.858614,"obs":18638},{"rank":23,"model":"Kimi K3 (Max)","org":"moonshot","score":1658.444967,"lo":1652.876874,"hi":1664.01306,"obs":23561},{"rank":24,"model":"Claude Opus 5 (High)","org":"anthropic","score":1656.445786,"lo":1651.182681,"hi":1661.70889,"obs":26727},{"rank":25,"model":"Muse Spark 1.3 (Max)","org":"meta","score":1652.320896,"lo":1645.666868,"hi":1658.974925,"obs":13627},{"rank":26,"model":"Hy4","org":"tencent","score":1650.088949,"lo":1638.102663,"hi":1662.075236,"obs":2909},{"rank":27,"model":"Muse Wonder (Max)","org":"meta","score":1645.939822,"lo":1637.579747,"hi":1654.299897,"obs":6833},{"rank":28,"model":"Inkling 2 Small","org":"thinky","score":1642.128705,"lo":1624.493414,"hi":1659.763996,"obs":1214},{"rank":29,"model":"Grok 4.7 (xHigh)","org":"xai","score":1639.02929,"lo":1631.599499,"hi":1646.45908,"obs":9526},{"rank":30,"model":"MiMo-V2.6-Flash","org":"xiaomi","score":1637.214747,"lo":1629.899401,"hi":1644.530093,"obs":10215}],"matches":{"gemini-flash":{"model":"Gemini 2.5 Flash","rank":132,"score":1416.861326,"board":"Text"},"llama-33-70b":{"model":"Llama 3.3 70B Instruct","rank":287,"score":1274.294079,"board":"Text"},"qwen-coder":{"model":"Qwen2.5-Coder-32B-Instruct","rank":312,"score":1230.038464,"board":"Text"},"llama-local":{"model":"Llama 3.1 8B Instruct","rank":338,"score":1186.571794,"board":"Text"}}};
window.FIXTURES.tasks.push.apply(window.FIXTURES.tasks, [{"id":"arenahard-b73a766a","title":"Wait Time After 1 AM","category":"Arena Hard","difficulty":"Easy","checkType":"judge only","prompt":"It is 1.00 o clock at night and I have to wait for 1.65 hours what time is it going to be after the wait is over?","source":{"label":"from Arena-Hard (Apache-2.0)","url":"https://huggingface.co/datasets/lmarena-ai/arena-hard-auto-v0.1","questionId":"b73a766af676460dabf4a58788c10b29"}},{"id":"arenahard-1d725bee","title":"Steps to Reach 40k","category":"Arena Hard","difficulty":"Easy","checkType":"judge only","prompt":"If I can walk 1700 steps every 15 min, how long would it take me to hit 40k steps?","source":{"label":"from Arena-Hard (Apache-2.0)","url":"https://huggingface.co/datasets/lmarena-ai/arena-hard-auto-v0.1","questionId":"1d725bee4b724e50aa5317f5adcaca9f"}},{"id":"arenahard-bd1d9d01","title":"Solar Panels for an EV","category":"Arena Hard","difficulty":"Medium","checkType":"judge only","prompt":"How many 400 watt solar panels would it take in Michigan to produce the same amount of power in a day as a EV car which drives 40 miles a day? Assume 4 peak sun hours per day in Michigan on average and that the car uses 0.3 kWh/mile","source":{"label":"from Arena-Hard (Apache-2.0)","url":"https://huggingface.co/datasets/lmarena-ai/arena-hard-auto-v0.1","questionId":"bd1d9d01bd714841a27916074a18ba9e"}},{"id":"arenahard-3f6cb811","title":"Longest Run of Zeros","category":"Arena Hard","difficulty":"Medium","checkType":"judge only","prompt":"write a python program to calculate max number of continuous zeroes surrounded by 1s in a binary string","source":{"label":"from Arena-Hard (Apache-2.0)","url":"https://huggingface.co/datasets/lmarena-ai/arena-hard-auto-v0.1","questionId":"3f6cb811fecc49b1887ce3f82efea6ac"}},{"id":"arenahard-4519accc","title":"Insect Between Two Trains","category":"Arena Hard","difficulty":"Medium","checkType":"judge only","prompt":"Two trains, train A and train B, are driving toward each other. They start 10 km from each other. Train A runs at 10 m/s and train B at 5 km/h. An insect flies back and forth between both trains at 50 km/h. What distance will the insect fly before both trains touch each other?","source":{"label":"from Arena-Hard (Apache-2.0)","url":"https://huggingface.co/datasets/lmarena-ai/arena-hard-auto-v0.1","questionId":"4519accc3c9743df9b335d9e823b213a"}},{"id":"arenahard-9c5e7d46","title":"Biggest Shippable Package","category":"Arena Hard","difficulty":"Hard","checkType":"judge only","prompt":"A package delivery Service will charge 3€ for shipping packages where the sum of the shortest and the longest side of the package must be below 50cm. What is the package with the biggest volume that can be shipped with this?","source":{"label":"from Arena-Hard (Apache-2.0)","url":"https://huggingface.co/datasets/lmarena-ai/arena-hard-auto-v0.1","questionId":"9c5e7d462cc34090b0b92d9bddf5f894"}}]);
/* END arena-reference */
