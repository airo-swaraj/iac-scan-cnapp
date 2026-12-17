output "cluster_name" {
  description = "EKS cluster name."
  value       = aws_eks_cluster.lab.name
}

output "vpc_id" {
  description = "ID of the dedicated learning VPC."
  value       = aws_vpc.lab.id
}

output "subnet_ids" {
  description = "Public subnets in two availability zones."
  value       = aws_subnet.public[*].id
}

output "configure_kubectl" {
  description = "Run this locally using the same AWS identity that created the cluster."
  value       = "aws eks update-kubeconfig --region ap-south-1 --name ${aws_eks_cluster.lab.name}"
}
