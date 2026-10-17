# S2 decision

**Decision: continue to Gate 3 design, with a hard freshness constraint.**

The simulator rejected the seeded unsafe buffer and returned two feasible options
without writes. Gate 3 must define snapshot age, resource privacy, upper bounds on
route enumeration, and a visible “simulation, not reservation” state. It must not
be connected to live booking until a concurrency experiment exists.
