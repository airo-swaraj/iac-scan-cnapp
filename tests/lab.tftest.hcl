mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = {
      names = ["ap-south-1a", "ap-south-1b"]
    }
  }

  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }
}

run "small_lab" {
  command = plan

  assert {
    condition = (
      length(aws_subnet.public) == 2 &&
      aws_subnet.public[0].availability_zone != aws_subnet.public[1].availability_zone &&
      aws_subnet.public[0].cidr_block == "10.0.0.0/25" &&
      aws_subnet.public[1].cidr_block == "10.0.0.128/25"
    )
    error_message = "The lab must have two non-overlapping subnets in distinct availability zones."
  }

  assert {
    condition = (
      aws_eks_node_group.lab.scaling_config[0].desired_size == 1 &&
      aws_eks_node_group.lab.scaling_config[0].min_size == 1 &&
      aws_eks_node_group.lab.scaling_config[0].max_size == 1
    )
    error_message = "The lab must request only one worker node."
  }

  assert {
    condition = (
      aws_eks_cluster.lab.vpc_config[0].endpoint_private_access &&
      aws_eks_cluster.lab.vpc_config[0].endpoint_public_access &&
      aws_eks_cluster.lab.vpc_config[0].public_access_cidrs == toset(["0.0.0.0/0"]) &&
      aws_eks_cluster.lab.access_config[0].authentication_mode == "API" &&
      aws_eks_cluster.lab.upgrade_policy[0].support_type == "STANDARD"
    )
    error_message = "Keep private API access enabled, allow public API access from any IPv4 address with IAM authentication, and use standard support."
  }
}
