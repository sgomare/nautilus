WORKER BUSY - PRIMARY ORCHESTRATOR CONTINUES EXECUTION
Hardware roles
Dell R720xd: Primary orchestrator and parallel execution node.
Base 3i: Secondary worker node with a maximum concurrency of ONE task.
Mandatory scheduling behavior
Before dispatching work, identify all independent work packages.
Check whether Base 3i is idle or processing a task.
If Base 3i is idle, dispatch the highest-priority suitable independent task.
If Base 3i is already processing a task, DO NOT queue additional work for it.
Immediately execute the next eligible task locally on Dell R720xd.
Continue processing independent tasks locally while Base 3i remains busy.
When Base 3i becomes available, dispatch the next suitable pending task.
Continue this process until all tasks are completed.
Execution ownership

DELL R720XD:

Task decomposition.
Complex reasoning.
Architectural analysis.
Dependency resolution.
Local execution of eligible tasks.
Integration.
Final verification.
Final decisions.

BASE 3i:

One delegated task at a time.
Independent exploration.
Isolated implementation.
Testing.
Documentation.
Independent review.

Base 3i model requirement

When delegating a task to Base 3i, the delegation prompt must include this instruction:
"Use opencode model strata-dellR720xd/qwen4 to finish this."
(strata-dellR720xd/qwen4 is the provider/model ID; the model display name is qwen4-35b-a3b-mx32-df.)

Critical scheduling constraints
Never leave the Dell R720xd idle while independent work is available.
Never wait for Base 3i when useful local work can proceed.
Never submit multiple concurrent jobs to the single-task worker.
Never delegate complex orchestration decisions simply because the worker is available.
Never block local execution waiting for a worker response.
Collect and integrate worker results as they become available.
Scheduling principle

IF BASE 3i IS BUSY: DELL R720XD EXECUTES NEXT ELIGIBLE TASK.

IF BASE 3i IS IDLE: DISPATCH NEXT SUITABLE INDEPENDENT TASK.

BOTH NODES SHOULD MAKE PROGRESS WHENEVER USEFUL WORK EXISTS.

The primary orchestrator retains control of the entire execution lifecycle.
