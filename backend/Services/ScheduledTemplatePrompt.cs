using AgentHub.Api.Models;
using k8s.Models;

namespace AgentHub.Api.Services;

/// <summary>
/// The task of a scheduled session (#724). Every run of a schedule starts from the CronJob's pod
/// template, where the task sits as the agent container's <c>AGENTHUB_PROMPT</c> variable, so a
/// changed task is exactly that one value replaced in the template. Jobs the controller already
/// created carry their own copy of the template, which is why a run in progress keeps its task.
/// Rejected: rebuilding the template from the record, for the reasons given on
/// <see cref="ScheduledTemplateSecrets"/>.
/// </summary>
public static class ScheduledTemplatePrompt
{
    public const string Variable = "AGENTHUB_PROMPT";

    /// <summary>The create-side rule, applied to an update: only a scheduled session takes a new
    /// task, and never a blank one. An interactive or autonomous session was handed its prompt
    /// when it first started and never reads it again, so storing a new one would only make the
    /// record disagree with what the agent was told.</summary>
    public static void Validate(SessionMode mode, string prompt)
    {
        if (mode != SessionMode.Scheduled)
            throw new ArgumentException("Only a scheduled session's task can be changed; other sessions already started on theirs.");
        if (string.IsNullOrWhiteSpace(prompt))
            throw new ArgumentException("A prompt is required for Autonomous/Scheduled sessions.");
    }

    /// <summary>The JSON Patch path of the variable's value. Throws
    /// <see cref="InvalidOperationException"/> for a template without it, which a hand-edited
    /// CronJob could be; refusing then is better than storing a task no run would get.</summary>
    public static string ValuePath(V1PodSpec spec)
    {
        var container = spec.Containers.ToList().FindIndex(c => c.Name == "agent");
        var variable = container < 0 ? -1 : spec.Containers[container].Env?.ToList().FindIndex(e => e.Name == Variable) ?? -1;
        if (variable < 0)
            throw new InvalidOperationException("This schedule's template has no task to replace. Recreate the session to change it.");
        return $"/spec/jobTemplate/spec/template/spec/containers/{container}/env/{variable}/value";
    }
}
