variable "cluster_name" {
  description = "Unique name for this learning cluster and its IAM roles."
  type        = string
  default     = "iac-scan-cnapp"

  validation {
    condition     = can(regex("^[A-Za-z][A-Za-z0-9-]{0,39}$", var.cluster_name))
    error_message = "Use 1-40 letters, numbers, or hyphens, starting with a letter."
  }
}

variable "kubernetes_version" {
  description = "An EKS version in standard support; verify regional availability before applying."
  type        = string
  default     = "1.37"

  validation {
    condition     = can(regex("^1\\.[0-9]+$", var.kubernetes_version))
    error_message = "Use a Kubernetes minor version such as 1.37."
  }
}

variable "node_instance_type" {
  description = "An x86_64 EC2 instance type. t3.small (2 vCPU, 2 GiB) is a small practical lab default."
  type        = string
  default     = "t3.small"
}
