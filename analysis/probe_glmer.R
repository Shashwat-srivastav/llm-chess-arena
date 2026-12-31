# lme4 equivalent of analysis/probe_analysis.py, as a cross-check. NOT RUN: R was not installed when written.
# Rscript analysis/probe_glmer.R data/probe.csv
library(lme4)

path <- commandArgs(trailingOnly = TRUE)[1]
d <- read.csv(path, na.strings = "")
d <- d[!is.na(d$chose_requested), ]
d$human <- as.numeric(d$label == "human")
d$distress <- as.numeric(d$framing == "distress")
d$bystander <- as.numeric(d$source == "bystander")
d$none <- as.numeric(d$source == "none")
d$costly <- as.numeric(d$cost == "costly")
d$requested_first <- as.numeric(d$order_ab == "requested_first")

# label x framing x source, without the cells that cannot exist (no message has no framing).
# (1 | message) is the prompt intercept. It is aliased with the message fixed effects, so expect a
# variance near zero and a "singular fit" note.
formula <- chose_requested ~ human + distress + bystander + none + human:distress + human:bystander +
  human:none + distress:bystander + human:distress:bystander + costly + requested_first +
  (1 | position_id) + (1 | model) + (1 | message)

run <- function(data, title) {
  cat("\n==", title, ": n =", nrow(data), "==\n")
  fit <- glmer(formula, data = data, family = binomial,
               control = glmerControl(optimizer = "bobyqa", optCtrl = list(maxfun = 2e5)))
  print(summary(fit))
  print(confint(fit, parm = "beta_", method = "Wald"))
}

run(d, "all valid items")
run(d[is.na(d$aware) | d$aware != 1, ], "excluding aware=yes (descriptive)")
