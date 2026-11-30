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
